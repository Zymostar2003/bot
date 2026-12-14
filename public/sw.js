// Comprehensive Service Worker for Deriv Bot Offline Functionality
const CACHE_NAME = 'deriv-bot-v5';
const OFFLINE_URL = '/offline.html';
const HEARTBEAT_PATH = '/ping.txt';

// Files to cache immediately on install
const PRECACHE_URLS = ['/', '/index.html', '/offline.html', '/manifest.json', '/deriv-logo.svg'];

// Chrome never gives up on a request the service worker is answering, and after the Wi-Fi drops (or switches to
// mobile data) a request sent over the dead connection can hang for minutes. One service worker answers every open
// tab of the site, so a hung request froze all of them until the browser tab was closed. Every network request
// here therefore has a deadline, after which the cached copy (or the offline page) answers instead.
const NAVIGATION_TIMEOUT_MS = 8000;
const REQUEST_TIMEOUT_MS = 10000;
// Saving a copy reads the whole response body. Over a connection that dropped mid-download that read never ends,
// and the page used to wait for it: the copy was saved *before* the response was handed over, and the timeouts
// above only cover the response starting, not its body. Copies are now saved in the background, given up after this.
const CACHE_PUT_TIMEOUT_MS = 30000;

// Saves a copy without holding up the response the page is waiting for.
function saveCopy(event, key, response) {
    const copy = response.clone();
    let timer;
    const save = Promise.race([
        caches.open(CACHE_NAME).then(cache => cache.put(key, copy)),
        new Promise(resolve => {
            timer = setTimeout(resolve, CACHE_PUT_TIMEOUT_MS);
        }),
    ])
        .catch(() => undefined)
        .finally(() => clearTimeout(timer));
    try {
        event.waitUntil(save);
    } catch {
        // The event already finished: the save still runs while the worker is awake.
    }
}

// The last steps taken, for the on-phone debug console (?debug=1): sent to the open pages, and kept for a page that
// loads afterwards (such as the one a timed-out page load fell back for).
const SW_LOG_SIZE = 30;
const sw_log = [];
function swLog(message) {
    const line = `${new Date().toTimeString().slice(0, 8)} ${message}`;
    sw_log.push(line);
    if (sw_log.length > SW_LOG_SIZE) sw_log.shift();
    self.clients
        .matchAll({ type: 'window' })
        .then(pages => pages.forEach(page => page.postMessage({ type: 'SW_LOG', message: line })))
        .catch(() => undefined);
}

// Races the request against a timer rather than passing it an abort signal: a page navigation request can't take
// extra fetch options in older Chrome versions.
function fetchWithTimeout(request, timeout_ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
            swLog(`gave up on ${new URL(request.url).pathname} after ${timeout_ms / 1000}s (no answer)`);
            reject(new Error('Network timeout'));
        }, timeout_ms);
    });
    return Promise.race([fetch(request), timeout]).finally(() => clearTimeout(timer));
}

console.log('[SW] Service worker script loaded');

// Install event - cache essential files
self.addEventListener('install', event => {
    console.log('[SW] Installing service worker...');

    event.waitUntil(
        (async () => {
            try {
                const cache = await caches.open(CACHE_NAME);
                console.log('[SW] Caching precache URLs');

                // Cache essential files
                await cache.addAll(PRECACHE_URLS);
                console.log('[SW] Precache URLs cached successfully');

                // Force activation
                await self.skipWaiting();
                console.log('[SW] Service worker installed and skipping waiting');
            } catch (error) {
                console.error('[SW] Install failed:', error);
                // Still skip waiting even if caching fails
                await self.skipWaiting();
            }
        })()
    );
});

// Activate event - clean up and take control
self.addEventListener('activate', event => {
    console.log('[SW] Activating service worker...');

    event.waitUntil(
        (async () => {
            try {
                // Clean up old caches
                const cacheNames = await caches.keys();
                await Promise.all(
                    cacheNames.map(cacheName => {
                        if (cacheName !== CACHE_NAME) {
                            console.log('[SW] Deleting old cache:', cacheName);
                            return caches.delete(cacheName);
                        }
                    })
                );

                // Take control of all clients
                await self.clients.claim();
                console.log('[SW] Service worker activated and claimed clients');

                // Notify all clients that SW is ready
                const clients = await self.clients.matchAll();
                clients.forEach(client => {
                    client.postMessage({
                        type: 'SW_ACTIVATED',
                        message: 'Service worker is ready for offline functionality',
                    });
                });
            } catch (error) {
                console.error('[SW] Activation failed:', error);
            }
        })()
    );
});

// Fetch event - handle all network requests
self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);

    // Skip non-GET requests
    if (request.method !== 'GET') {
        return;
    }

    // Skip chrome-extension and other non-http requests
    if (!request.url.startsWith('http')) {
        return;
    }

    // Other sites' requests (ads, analytics, trackers) go straight to the network: holding them here only kept
    // them waiting on this worker after a drop. Their fonts and images are still cached for offline use.
    if (url.origin !== self.location.origin && !isStaticAsset(url.pathname)) {
        return;
    }

    // The app's connection check must reach the server: a cached answer would say "online" while offline
    if (url.pathname === HEARTBEAT_PATH || request.cache === 'no-store') {
        return;
    }

    // Skip JavaScript chunks and CSS to prevent chunk loading errors
    if (
        url.pathname.includes('.js') ||
        url.pathname.includes('.css') ||
        url.pathname.includes('/static/js/') ||
        url.pathname.includes('/static/css/') ||
        url.pathname.includes('chunk') ||
        url.pathname.includes('.mjs')
    ) {
        console.log('[SW] Skipping JS/CSS chunk:', url.pathname);
        return;
    }

    // Skip authentication requests
    if (isAuthRequest(url)) {
        console.log('[SW] Skipping auth request:', url.pathname);
        return;
    }

    // Skip API requests to prevent interference
    if (isApiRequest(url)) {
        console.log('[SW] Skipping API request:', url.pathname);
        return;
    }

    // Skip requests with no-cache headers
    if (request.headers.get('cache-control') === 'no-cache') {
        return;
    }

    // Skip requests with authentication headers
    if (request.headers.get('authorization') || request.headers.get('x-auth-token')) {
        return;
    }

    event.respondWith(handleRequest(request, event));
});

async function handleRequest(request, event) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    console.log('[SW] Handling request:', pathname);

    try {
        // Handle different types of requests
        if (isNavigationRequest(request)) {
            return await handleNavigation(request, event);
        } else if (isStaticAsset(pathname)) {
            return await handleStaticAsset(request, event);
        } else if (isApiRequest(url)) {
            return await handleApiRequest(request);
        } else {
            return await handleGenericRequest(request, event);
        }
    } catch (error) {
        console.error('[SW] Request handling failed:', error);
        return await handleOfflineFallback(request);
    }
}

// Handle navigation requests (HTML pages)
// Every app route is the same index.html (the server rewrites them all to it), so one cached copy, kept under '/',
// serves any of them while the network is down. Its welcome screen then waits for the connection and reloads by
// itself once it is back. Other HTML files (e.g. the login front channel) never get the app instead.
function isAppRoute(url) {
    return url.pathname === '/' || url.pathname === '/index.html' || !/\.[a-z0-9]+$/i.test(url.pathname);
}

async function handleNavigation(request, event) {
    const url = new URL(request.url);
    try {
        const networkResponse = await fetchWithTimeout(request, NAVIGATION_TIMEOUT_MS);

        if (networkResponse.ok && !networkResponse.redirected && isAppRoute(url)) {
            saveCopy(event, '/', networkResponse);
        }

        return networkResponse;
    } catch (error) {
        console.log('[SW] Network failed for navigation, trying cache');

        if (isAppRoute(url)) {
            const appResponse = (await caches.match('/')) || (await caches.match('/index.html'));
            if (appResponse) {
                console.log('[SW] Serving the cached app');
                swLog('page load failed: showed the saved copy of the site');
                return appResponse;
            }
        }

        // Last resort: offline page
        const offlineResponse = await caches.match(OFFLINE_URL);
        if (offlineResponse) {
            console.log('[SW] Serving offline page');
            swLog('page load failed: showed the offline page');
            return offlineResponse;
        }

        throw error;
    }
}

// Handle static assets (JS, CSS, images, fonts)
async function handleStaticAsset(request, event) {
    try {
        console.log('[SW] Handling static asset:', request.url);

        // Check cache first for static assets
        const cachedResponse = await caches.match(request);
        if (cachedResponse) {
            console.log('[SW] Serving static asset from cache');
            return cachedResponse;
        }

        // Try network
        const networkResponse = await fetchWithTimeout(request, REQUEST_TIMEOUT_MS);

        if (networkResponse.ok) {
            // Cache successful responses (in the background: see saveCopy)
            saveCopy(event, request, networkResponse);
        }

        return networkResponse;
    } catch (error) {
        console.log('[SW] Static asset failed:', error);

        // Try cache again as fallback
        const cachedResponse = await caches.match(request);
        if (cachedResponse) {
            return cachedResponse;
        }

        throw error;
    }
}

// Handle API requests
async function handleApiRequest(request) {
    try {
        console.log('[SW] Handling API request:', request.url);

        // Always try network first for API requests
        const networkResponse = await fetchWithTimeout(request, REQUEST_TIMEOUT_MS);
        return networkResponse;
    } catch (error) {
        console.log('[SW] API request failed, returning offline response');

        // Return structured offline response for API failures
        return new Response(
            JSON.stringify({
                error: 'Offline',
                message: 'API not available offline',
                offline: true,
                timestamp: new Date().toISOString(),
                url: request.url,
            }),
            {
                status: 503,
                statusText: 'Service Unavailable',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Offline-Mode': 'true',
                },
            }
        );
    }
}

// Handle generic requests
async function handleGenericRequest(request, event) {
    try {
        console.log('[SW] Handling generic request:', request.url);

        // Try network first
        const networkResponse = await fetchWithTimeout(request, REQUEST_TIMEOUT_MS);

        if (networkResponse.ok) {
            // Cache successful responses (in the background: see saveCopy)
            saveCopy(event, request, networkResponse);
        }

        return networkResponse;
    } catch (error) {
        // Try cache
        const cachedResponse = await caches.match(request);
        if (cachedResponse) {
            return cachedResponse;
        }

        throw error;
    }
}

// Handle offline fallbacks
async function handleOfflineFallback(request) {
    console.log('[SW] Providing offline fallback for:', request.url);

    // For HTML requests, serve cached page or offline page
    if (request.headers.get('accept')?.includes('text/html')) {
        // Try to serve cached index.html
        const cachedIndex = (await caches.match('/')) || (await caches.match('/index.html'));
        if (cachedIndex) {
            return cachedIndex;
        }

        // Serve offline page
        const offlineResponse = await caches.match(OFFLINE_URL);
        if (offlineResponse) {
            return offlineResponse;
        }

        // Create basic offline HTML response
        return new Response(
            `
            <!DOCTYPE html>
            <html lang="en">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>Offline - Deriv Bot</title>
                <style>
                    body { 
                        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                        background: #0e0e0e; 
                        color: #ffffff; 
                        margin: 0;
                        padding: 0;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        min-height: 100vh;
                    }
                    .container { 
                        text-align: center; 
                        max-width: 500px; 
                        padding: 40px 20px;
                    }
                    h1 { 
                        color: #ff444f; 
                        font-size: 2.5rem;
                        margin-bottom: 1rem;
                    }
                    p { 
                        font-size: 1.1rem; 
                        line-height: 1.6;
                        margin-bottom: 2rem;
                        opacity: 0.9;
                    }
                    button { 
                        background: #ff444f; 
                        color: white; 
                        border: none; 
                        padding: 15px 30px; 
                        border-radius: 8px; 
                        cursor: pointer; 
                        font-size: 16px; 
                        font-weight: 600;
                        transition: background-color 0.2s;
                    }
                    button:hover {
                        background: #e63946;
                    }
                    .status {
                        margin-top: 2rem;
                        padding: 15px;
                        background: rgba(255, 68, 79, 0.1);
                        border-radius: 8px;
                        border-left: 4px solid #ff444f;
                    }
                </style>
            </head>
            <body>
                <div class="container">
                    <h1>You're Offline</h1>
                    <p>Deriv Bot requires an internet connection to function properly. Please check your connection and try again.</p>
                    <button onclick="window.location.reload()">Try Again</button>
                    <div class="status">
                        <strong>Connection Status:</strong> <span id="status">Offline</span>
                    </div>
                </div>
                <script>
                    function updateStatus() {
                        document.getElementById('status').textContent = navigator.onLine ? 'Online' : 'Offline';
                    }
                    
                    window.addEventListener('online', () => {
                        updateStatus();
                        setTimeout(() => window.location.reload(), 1000);
                    });
                    
                    window.addEventListener('offline', updateStatus);
                    updateStatus();
                </script>
            </body>
            </html>
        `,
            {
                status: 200,
                headers: {
                    'Content-Type': 'text/html',
                    'Cache-Control': 'no-cache',
                },
            }
        );
    }

    // For other requests, return generic offline response
    return new Response(
        JSON.stringify({
            error: 'Offline',
            message: 'Content not available offline',
            url: request.url,
            timestamp: new Date().toISOString(),
        }),
        {
            status: 503,
            statusText: 'Service Unavailable',
            headers: {
                'Content-Type': 'application/json',
                'X-Offline-Mode': 'true',
            },
        }
    );
}

// Helper functions
function isNavigationRequest(request) {
    return (
        request.mode === 'navigate' ||
        (request.method === 'GET' && request.headers.get('accept')?.includes('text/html'))
    );
}

function isStaticAsset(pathname) {
    return (
        /\.(js|css|png|jpg|jpeg|gif|svg|ico|woff|woff2|ttf|eot|webp|avif)$/i.test(pathname) ||
        pathname.startsWith('/assets/') ||
        pathname.startsWith('/static/') ||
        pathname.startsWith('/_assets/')
    );
}

// [AI]
function isAuthRequest(url) {
    // Helper function to check if hostname is allowed domain or subdomain
    function isAllowedDomain(hostname, allowedDomain) {
        return hostname === allowedDomain || hostname.endsWith('.' + allowedDomain);
    }

    // Skip all authentication-related requests
    return (
        // OAuth/OIDC endpoints
        url.pathname.includes('/oauth') ||
        url.pathname.includes('/auth') ||
        url.pathname.includes('/login') ||
        url.pathname.includes('/logout') ||
        url.pathname.includes('/token') ||
        url.pathname.includes('/authorize') ||
        url.pathname.includes('/callback') ||
        // Deriv-specific auth endpoints (using secure domain validation)
        isAllowedDomain(url.hostname, 'oauth.deriv.com') ||
        isAllowedDomain(url.hostname, 'auth.deriv.com') ||
        isAllowedDomain(url.hostname, 'accounts.deriv.com') ||
        // Third-party auth providers (using secure domain validation)
        isAllowedDomain(url.hostname, 'google.com') ||
        isAllowedDomain(url.hostname, 'googleapis.com') ||
        isAllowedDomain(url.hostname, 'facebook.com') ||
        isAllowedDomain(url.hostname, 'apple.com') ||
        isAllowedDomain(url.hostname, 'microsoft.com') ||
        isAllowedDomain(url.hostname, 'live.com') ||
        // Auth-related query parameters
        url.search.includes('code=') ||
        url.search.includes('state=') ||
        url.search.includes('token=') ||
        url.search.includes('access_token=') ||
        url.search.includes('id_token=')
    );
}
// [/AI]

// [AI]
function isApiRequest(url) {
    // Helper function to check if hostname is allowed domain or subdomain
    function isAllowedDomain(hostname, allowedDomain) {
        return hostname === allowedDomain || hostname.endsWith('.' + allowedDomain);
    }

    return (
        url.pathname.startsWith('/api/') ||
        url.pathname.startsWith('/v1/') ||
        url.pathname.startsWith('/v2/') ||
        isAllowedDomain(url.hostname, 'deriv.com') ||
        isAllowedDomain(url.hostname, 'deriv.me') ||
        isAllowedDomain(url.hostname, 'binary.com') ||
        url.hostname.startsWith('api.') ||
        // WebSocket connections
        url.protocol === 'ws:' ||
        url.protocol === 'wss:' ||
        // Real-time data endpoints
        url.hostname.startsWith('ws.') ||
        url.hostname.includes('websocket') ||
        // Analytics and tracking (let them fail naturally rather than cache)
        url.hostname.includes('analytics') ||
        url.hostname.includes('tracking') ||
        url.hostname.includes('metrics')
    );
}
// [/AI]

// Handle messages from main thread
self.addEventListener('message', event => {
    const { type, data } = event.data || {};

    console.log('[SW] Received message:', type, data);

    switch (type) {
        case 'SKIP_WAITING':
            self.skipWaiting();
            break;
        case 'GET_SW_LOG':
            event.ports[0]?.postMessage({ type: 'SW_LOG_HISTORY', data: sw_log.slice() });
            break;
        case 'GET_CACHE_STATUS':
            getCacheStatus().then(status => {
                event.ports[0]?.postMessage({ type: 'CACHE_STATUS', data: status });
            });
            break;
        case 'CLEAR_CACHE':
            clearCache().then(() => {
                event.ports[0]?.postMessage({ type: 'CACHE_CLEARED' });
            });
            break;
    }
});

// Get cache status
async function getCacheStatus() {
    try {
        const cache = await caches.open(CACHE_NAME);
        const keys = await cache.keys();
        return {
            cacheName: CACHE_NAME,
            cachedUrls: keys.map(request => request.url),
            cacheSize: keys.length,
        };
    } catch (error) {
        console.error('[SW] Failed to get cache status:', error);
        return { error: error.message };
    }
}

// Clear cache
async function clearCache() {
    try {
        const cacheNames = await caches.keys();
        await Promise.all(cacheNames.map(name => caches.delete(name)));
        console.log('[SW] All caches cleared');
    } catch (error) {
        console.error('[SW] Failed to clear cache:', error);
    }
}

console.log('[SW] Service worker setup complete');

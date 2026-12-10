# Deriv Automated Trading Workspace

A third-party web app for [Deriv](https://deriv.com) traders, modeled on the kind of product dollarprinter.com offers: a "precision trading workspace" where users sign in with their Deriv account, automate their trades, and learn as they go.

> **Disclaimer:** This is an independent third-party project, not affiliated with or endorsed by Deriv. Trading derivatives carries a high risk of loss. Nothing here is financial advice and no profit is guaranteed. Always test on a **demo account** first.

---

## What the site does

| Area                   | Description                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| **Sign in with Deriv** | OAuth 2.0 + PKCE login/sign-up, demo and real accounts                                        |
| **Bot runner**         | Run automated strategies against the Deriv API (e.g. Rise/Fall, Even/Odd, Over/Under, Digits) |
| **Bot import**         | Upload Deriv Bot XML files and run or edit them in the workspace                              |
| **Strategy library**   | Preset strategies with clear risk labels (Martingale, D'Alembert, Oscar's Grind and your own) |
| **Risk controls**      | Stake limits, take profit, stop loss, max consecutive losses, kill switch                     |
| **Live dashboard**     | Balance, open contracts, transactions, journal/log of every bot action                        |
| **Market data**        | Live ticks and candles over WebSocket                                                         |
| **Learn section**      | Guides, strategy explainers and demo-first onboarding                                         |
| **Referral tracking**  | Optional Deriv partner/affiliate attribution                                                  |

---

## Requirements

| Requirement                       | Notes                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------- |
| Deriv account                     | Demo account is enough for development                                            |
| Deriv developer account           | [developers.deriv.com](https://developers.deriv.com)                              |
| Registered application            | Gives you your App ID / Client ID. Legacy V1 App IDs do not work with the new API |
| HTTPS redirect URI                | Registered in the dashboard; must match exactly, subpaths included                |
| Node.js 24.x                      | Required by `package.json` (`engines.node`)                                       |
| Hosting with HTTPS                | Vercel, Netlify, Render, VPS, etc.                                                |
| Domain name                       | For your production site and redirect URI                                         |
| Deriv Partners account (optional) | If you want referral/affiliate tracking on sign-ups                               |

---

## Getting started

### 1. Register your Deriv app

1. Log in at [developers.deriv.com](https://developers.deriv.com).
2. In the **Dashboard**, register a new application of type **OAuth 2.0**.
3. Add your redirect URI(s), for example `https://yourdomain.com/callback`.
4. Copy your **Client ID / App ID**.

### 2. Clone and install

```bash
git clone https://github.com/Biyaki25/bot.git
cd bot
npm install
```

### 3. App ID and server

The app currently picks its App ID and WebSocket server in `src/components/shared/utils/config/config.ts`:

- Add your production domain and App ID to `domain_app_ids`.
- For testing, you can override both at runtime from the `/endpoint` page (stored as `config.app_id` and `config.server_url` in localStorage).

Optional build-time variables (analytics, Google Drive, feature flags, translations) go in a `.env` file. See the **Environment Variables** section of `CLAUDE.md` for the full list.

Planned variables for the new Deriv OAuth 2.0 API (not yet read by the code):

```env
DERIV_CLIENT_ID=your_client_id
DERIV_APP_ID=your_app_id
DERIV_REDIRECT_URI=https://yourdomain.com/callback
DERIV_AUTH_URL=https://auth.deriv.com/oauth2/auth
DERIV_TOKEN_URL=https://auth.deriv.com/oauth2/token
DERIV_REST_BASE=https://api.derivws.com
```

Never commit `.env`. Never put secrets or personal access tokens in frontend code.

### 4. Run

```bash
npm run start      # development server on https://localhost:8443 (alias: npm run dev)
npm run build      # production build to dist/
npm run serve      # serve the production build locally
npm test           # run Jest tests
npm run test:lint  # ESLint + Prettier checks
```

---

## Authentication (OAuth 2.0 + PKCE)

1. Generate a `code_verifier`, `code_challenge` and `state`.
2. Redirect the user to `https://auth.deriv.com/oauth2/auth` with `response_type=code`, `client_id`, `redirect_uri`, `scope`, `state` and the PKCE challenge.
3. Deriv redirects back to your `redirect_uri` with a `code`.
4. Verify `state`, then exchange the code at `https://auth.deriv.com/oauth2/token` (`grant_type=authorization_code`, `client_id`, `code`, `code_verifier`, `redirect_uri`).
5. Use the returned Bearer access token for API calls. Tokens are short-lived, so handle expiry.

**Scopes:** `trade`, `account_manage`, `application_read`, `payment`. Request only what you need; a bot runner mainly needs `trade`.

**REST headers:**

```
Authorization: Bearer <ACCESS_TOKEN>
Deriv-App-ID: <YOUR_APP_ID>
```

For WebSocket trading, the API issues an authenticated WebSocket URL via an OTP request. See the [workflows guide](https://developers.deriv.com/docs/workflows) for current endpoints and message formats.

---

## How the bot engine works

```
Market ticks (WebSocket)
        │
        ▼
  Strategy logic ──► Risk checks ──► Proposal ──► Buy
        ▲                                          │
        └──── Result / profit-loss ◄───────────────┘
                     │
                     ▼
             Journal + dashboard
```

1. Subscribe to ticks for the chosen symbol.
2. Strategy decides whether the purchase condition is met.
3. Risk layer checks stake, daily loss limit, take profit/stop loss and loss streaks.
4. Request a proposal, then buy.
5. Track the contract to settlement, update the stake logic, log everything.
6. Stop automatically when a limit is hit.

**Run bots in the browser tab or on your server?** Browser-run bots stop when the tab closes. Server-run bots need secure token storage, per-user isolation, and extra compliance care. Decide this early.

---

## Project structure

```
├── public/                     # static assets, service worker, PWA manifest
├── src/
│   ├── app/                    # App root, AuthWrapper, routing
│   ├── components/             # layout (header/footer), journal, run panel, transactions, devtools guard
│   ├── external/bot-skeleton/  # bot engine: Blockly blocks, trade engine, Deriv API services
│   ├── hooks/                  # shared React hooks
│   ├── pages/                  # dashboard, bot-builder, chart, signal-engine, scanner, tutorials, ...
│   ├── stores/                 # MobX stores (RootStore + domain stores)
│   ├── utils/  constants/      # helpers and config
│   ├── xml/                    # strategy templates (Deriv Bot XML)
│   └── main.tsx                # entry point
├── rsbuild.config.ts           # build config (Rsbuild)
├── vercel.json                 # Vercel deployment
└── README.md
```

---

## Safety and compliance checklist

- [ ] Demo account is the default; real account requires explicit confirmation
- [ ] Risk warning on landing page and before every bot start
- [ ] No profit guarantees or "get rich" claims in copy or marketing
- [ ] Hard limits: max stake, max loss per session, max consecutive losses
- [ ] Clearly flag high-risk strategies (Martingale can escalate losses quickly)
- [ ] Validate `state`; use PKCE; HTTPS everywhere
- [ ] Never log or expose tokens
- [ ] Privacy policy and terms of use
- [ ] Check Deriv's third-party API terms and your target countries' rules on trading tools and education
- [ ] Age and jurisdiction restrictions where required

---

## Roadmap

- [ ] OAuth login and token handling
- [ ] Live ticks and chart
- [ ] Single bot on demo (Rise/Fall)
- [ ] Risk manager and kill switch
- [ ] Journal and transaction history
- [ ] Deriv Bot XML import
- [ ] Strategy library
- [ ] Learn section
- [ ] Real account support
- [ ] Referral tracking

---

## Contributing

1. Fork the repo
2. `git checkout -b feature/my-feature`
3. Commit and push (commit messages follow [Conventional Commits](https://www.conventionalcommits.org))
4. Open a Pull Request

---

## Resources

- [Deriv API docs](https://developers.deriv.com)
- [OAuth 2.0 guide](https://developers.deriv.com/docs/oauth)
- [Complete workflows](https://developers.deriv.com/docs/workflows)
- [Deriv Bot overview](https://deriv.com/help-centre/deriv-bot)

## License

MIT

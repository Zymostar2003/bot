// Read-aloud and voice input for the Copilot, where the browser has them.

export const speechOk = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

export const plainText = (text: string) => text.replace(/\*\*/g, '').replace(/^[*-]\s+/gm, '');

export const speak = (text: string) => {
    if (!speechOk()) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(plainText(text));
    u.rate = 1.05;
    window.speechSynthesis.speak(u);
};

export const stopSpeaking = () => {
    if (speechOk()) window.speechSynthesis.cancel();
};

export type TRecognition = {
    lang: string;
    interimResults: boolean;
    onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
    onend: (() => void) | null;
    onerror: (() => void) | null;
    start: () => void;
    stop: () => void;
};

export const recognitionClass = (): (new () => TRecognition) | null => {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as Record<string, unknown>;
    return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as (new () => TRecognition) | null;
};

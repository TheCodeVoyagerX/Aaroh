import { Buffer } from 'buffer';

// Stellar XDR uses these web globals. Expo supplies UTF-8 encoding through Hermes.
globalThis.atob ??= (value: string) => Buffer.from(value, 'base64').toString('latin1');
globalThis.btoa ??= (value: string) => Buffer.from(value, 'latin1').toString('base64');

// Google OAuth client for the "Desktop app" type.
// Baked in at build time from env (see .env.example / CI secrets).
// For installed apps Google treats the client secret as non-confidential;
// PKCE is what actually protects the sign-in.

declare const __GOOGLE_CLIENT_ID__: string;
declare const __GOOGLE_CLIENT_SECRET__: string;

export const GOOGLE_CLIENT_ID = __GOOGLE_CLIENT_ID__;
export const GOOGLE_CLIENT_SECRET = __GOOGLE_CLIENT_SECRET__;

export const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload', // upload videos
  'https://www.googleapis.com/auth/youtube', // edit descriptions, make playlists
];

export const isConfigured = () => Boolean(GOOGLE_CLIENT_ID);

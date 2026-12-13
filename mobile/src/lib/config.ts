/**
 * Address of the backend, for example http://192.168.1.20:3000/v1 while developing.
 * Set EXPO_PUBLIC_API_URL in mobile/.env.local. EXPO_PUBLIC_ values are built into
 * the app and can be read by anyone, so never put a secret in one.
 */
const url = (process.env.EXPO_PUBLIC_API_URL || 'https://igotu.onrender.com/v1').replace(/\/+$/, '');

if (!__DEV__ && !url.startsWith('https://')) throw new Error('The backend address must use https');

export const API_URL = url;

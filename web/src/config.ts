// Cloudflare Turnstile site key (public). Leave empty to hide the bot-check
// widget everywhere on the site; set it together with the worker's
// TURNSTILE_SITE_KEY ([vars]) and TURNSTILE_SECRET_KEY (secret).
export const TURNSTILE_SITE_KEY = '';

// Where the site's forms post. The worker allows CORS from the apex and www.
export const API_ORIGIN = 'https://api.signaladvise.com';

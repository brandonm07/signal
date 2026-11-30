import { defineConfig } from 'astro/config';
import tailwind from '@astrojs/tailwind';

export default defineConfig({
  site: 'https://signaladvise.com',
  // Emit /faq.html (served at /faq) rather than /faq/index.html (served at
  // /faq/), so every URL matches the slash-less canonical in Base.astro.
  build: { format: 'file' },
  integrations: [tailwind({ applyBaseStyles: false })],
});

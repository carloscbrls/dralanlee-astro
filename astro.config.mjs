import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://dralanlee.com',
  integrations: [sitemap({
    filter: (page) => !page.includes('/portal'),
    lastmod: new Date(),
  })],
  compressHTML: true,
  build: {
    inlineStylesheets: 'auto',
  },
});

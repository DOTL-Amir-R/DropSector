import { defineCloudflareConfig } from '@opennextjs/cloudflare';

export default defineCloudflareConfig({
  // Optional: enable R2 incremental caching after creating an R2 bucket in wrangler.jsonc
});

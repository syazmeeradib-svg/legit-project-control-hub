import { defineCloudflareConfig } from "@opennextjs/cloudflare";
export default defineCloudflareConfig(); // every page is rendered per request, so no page cache is configured

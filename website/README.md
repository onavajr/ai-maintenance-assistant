# AI Maintenance Assistant independent public website

This website is separate from the real SaaS application. It does not duplicate the application's accounts or data. All existing functionality remains in the ai-maintenance-assistant repository.

Preview public/index.html directly, or open the standalone HTML supplied with this release.

Deployment:
1. Create a separate GitHub repository (ai-maintenance-website).
2. Commit the source files, including public and wrangler.jsonc.
3. In Cloudflare Workers & Pages connect that repository. Root directory: repository root. Build command: none. Deploy command: npx wrangler deploy.
4. Verify the Worker URL and connect the owned business domain. No domain has been purchased or connected here.

Configuration: edit public/settings.js to set the verified HTTPS applicationUrl and approved business contactEmail. Keep both empty until ready. Empty settings do not collect any visitor data or direct visitors to a nonexistent app.
Pricing is pending approval. The interface illustration uses fictional example equipment, not live data. The factory artwork is reused from the actual Maintenance Assistant project.
The portfolio should link to the verified independent website once active. Do not duplicate the application or store secrets in public files.

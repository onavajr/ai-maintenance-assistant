# AI Maintenance Assistant independent public website

This website is separate from the real SaaS application. It does not duplicate the application's accounts or data. All existing functionality remains in the ai-maintenance-assistant repository.

Preview public/index.html directly, or open the standalone HTML supplied with this release.

## Deployment

- GitHub repository: onavajr/ai-maintenance-assistant
- Production branch: release/beta
- Cloudflare Worker: ai-maintenance-website
- Root directory: website
- Build command: none
- Deploy command: test -f wrangler.jsonc && npx wrangler deploy
- Public assets: website/public only
- Preview builds: disabled
- Registered business domain: mymaintenanceai.com. Connect the root and www hostnames after a successful build.

Verify the deployed site before linking it from the portfolio. The SaaS application requires its own verified deployment.

Configuration: edit public/settings.js to set the verified HTTPS applicationUrl and approved business contactEmail. Keep both empty until ready. Empty settings do not collect any visitor data or direct visitors to a nonexistent app.

Pricing is pending approval. The interface illustration uses fictional example equipment, not live data. The factory artwork is reused from the actual Maintenance Assistant project.

The portfolio should link to the verified independent website once active. Do not duplicate the application or store secrets in public files.

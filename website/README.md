# AI Maintenance Assistant independent public website


This website is separate from the real SaaS application. It does not duplicate the application's accounts or data. All existing functionality remains in the ai-maintenance-assistant repository.


Preview public/index.html directly, or open the standalone HTML supplied with this release.


## Deployment


- GitHub repository: onavajr/ai-maintenance-assistant
- Production branch: feature/public-company-registration
- Cloudflare Worker: ai-maintenance-website
- Root directory: website
- Build command: none
- Deploy command: test -f wrangler.jsonc && npx wrangler deploy
- Public assets: website/public only
- Preview builds: disabled
- Registered business domains: https://mymaintenanceai.com and https://www.mymaintenanceai.com. Application: https://app.mymaintenanceai.com.


Verify that the site links to the live application and that the registration and sign-in screens are reachable after each deployment.


Configuration: edit public/settings.js to set the verified HTTPS applicationUrl and approved business contactEmail. The application URL must remain https://app.mymaintenanceai.com/. Leave contactEmail empty until an approved business inbox is available.


Company registration is free; subscription pricing and paid AI availability remain subject to configuration. The interface illustration uses fictional example equipment, not live data. The factory artwork is reused from the actual Maintenance Assistant project.


The portfolio should link to the verified official website. Do not duplicate the application or store secrets in public files.

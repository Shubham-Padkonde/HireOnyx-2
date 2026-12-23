# Five HireOnyx designs

This is a local comparison app in a separate Vite entry point. The public build does not include the review toolbar, artwork, example roles or role switcher. The five implementations share an in-memory model to keep the interaction comparable when switching layouts. No sign-in, network access or real uploads are required. Reload to discard changes.

## Selected Summit preview

Run `npm run build:summit --prefix frontend/editions` from the repository root after installing the preview dependencies. Open `frontend/editions/dist/summit/index.html` to try Summit alone. The logo has a small Sample data label instead of the design selector. This build includes the same recruiter board stylesheet used by the authenticated client, so keep `frontend/src/pages/recruiter/hiring-board.css` in the source tree when rebuilding. The compiled HTML is self-contained.

In Recruiter, filter the board, open a card with Manage, and pause or reopen an approved listing. New postings enter Awaiting review. Approve one in Admin and return to Find jobs to apply with sample data. The public and saved counts both respect search filters.

## Compare the layouts

Open the built HTML in a current desktop browser. Choose a design along the top. On narrow screens use the selector or arrows. Each design has a light and a dark mode. Compare the same task between designs without losing your filters or open page.

1. **Summit** uses mountain photography-style artwork, glass search and a grid of listings.
2. **Edition** uses a newspaper masthead and a lead story, followed by a ranked listing index.
3. **Relay** keeps job results and job details side by side on large screens. On phones use the lower navigation bar.
4. **Forma** has a cobalt sculpture, a compact field index and expandable job rows.
5. **Sidekick** uses raised buttons, illustrated tickets and a hiring board grouped by status.

Try posting a sample role in Recruiter, approving it in Admin, finding the role in the results, applying with the sample PDF and checking Applications. In Relay the sections are Hiring, Review, Explore and Tracker. Job and employer examples are fictional. The preview never reads a personal document. Role switching is confined to this preview.

## Implementation

| Open source project | Component | Used in |
| --- | --- | --- |
| [shadcn/ui](https://github.com/shadcn-ui/ui) | Action.jsx adapts the Button source with variants, sizing and Slot composition. | Shared dialog actions and Forma |
| [daisyUI](https://github.com/saadeghi/daisyui) | Installed button styles control button depth and press feedback. | Sidekick |
| [Material UI](https://github.com/mui/material-ui) | ButtonBase supports compact controls in the workspace. | Relay |
| [Ant Design](https://github.com/ant-design/ant-design) | Segmented, Button and Pagination use a scoped theme. | Edition |
| [Mantine](https://github.com/mantinedev/mantine) | Tabs and MantineProvider handle the list views. | Relay |
| [Headless UI](https://github.com/tailwindlabs/headlessui) | Dialog handles focus and dismissal for filters, applications and reviews. | All five |
| [Radix Primitives](https://github.com/radix-ui/primitives) | Switch handles theme selection. Slot composes the shared button. | Summit and shared actions |
| [Lucide](https://github.com/lucide-icons/lucide) | Search, saved jobs, status, navigation and theme icons. | All five |
| [Chakra UI](https://github.com/chakra-ui/chakra-ui) | IconButton and ChakraProvider run the compact toolbar controls. | Forma |
| [HeroUI](https://github.com/heroui-inc/heroui) | Button handles primary and secondary actions. | Summit |

One [adapted source component](https://github.com/shadcn-ui/ui/blob/main/apps/v4/registry/new-york-v4/ui/button.tsx) and nine component libraries are in the preview. The production client has a separate dependency list, described in [the application review](../../quality/component-review.md). Design-specific artwork is bundled locally. Brand marks come from [Simple Icons](https://github.com/simple-icons/simple-icons) v13. Fonts are bundled through Fontsource. See NOTICES.txt and the open-source-licenses template in the built HTML.

## Local checks

Run these commands from the repository root with Node 24 and npm. Set CHROME_PATH to a local Chromium or Chrome executable.

```sh
npm ci --ignore-scripts --prefix frontend/editions
npm run build --prefix frontend/editions
npm run build:summit --prefix frontend/editions
npm test --prefix frontend/editions
npm ci --ignore-scripts --prefix quality
node quality/edition-flow.mjs
SUMMIT_ONLY=1 node quality/edition-flow.mjs
node quality/editions.mjs
CHECK_A11Y=1 WIDTHS=1440,390 node quality/editions.mjs
```

The offline file is `frontend/editions/dist/index.html`. Set QA_SNAPSHOTS to a directory to save viewport captures. The layout tests cover 320, 390, 820 and 1440 CSS pixels. Automated checks cover selected WCAG rules and do not establish full accessibility compliance.

## Shared feature in the actual application

The existing job search client and Express endpoint support an optional positive integer `minSalary` in monthly INR up to 2147483647. A listing matches when its published maximum reaches that amount. A listing with just a minimum uses that figure. A listing without pay is excluded when the filter is active. The threshold is a comparison of published figures, not a guaranteed offer. Use `sort=salary` for highest disclosed pay first or the default `sort=newest`. Ties use creation time and ID. The server validates both inputs before querying PostgreSQL.

The comparison app uses sample data. The authenticated pages use separate controls and API requests. Verify those through the main application tests before a release. The production client and backend changes are independently testable with the repository's normal test commands.

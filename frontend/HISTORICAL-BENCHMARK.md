# Historical benchmark dashboard view

Open the main frontend and choose **Historical benchmark** in the top bar, or open the frontend with `?view=historical`. The new route is lazy-loaded and does not mount the live map. Back to dashboard preserves the remaining query parameters. The view uses an aggregate snapshot derived from the three reports pinned at commit 46d37931ac119d310cd3f7596766fd5c70c056f9, and offers a local JSON export.

The public view deliberately excludes the raw imagery, model weights, individual predictions and any vessel identifiers, coordinates, or observation timestamps. It does not execute inference or validate a live feed.

Verification during this change: 11 source-consistency and insertion checks executed against the repository contents. New Vitest snapshot tests are provided but full npm build, test suite, browser launch, and Windows verification have not been executed. The existing map implementation and provider adapters are unchanged.

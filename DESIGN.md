# Playground Workbench design

## Overview

Playground extends the DSH workspace. Follow the native application’s typography,
theme and interaction conventions. Keep the controller conversation central and
show delegated tasks beside it. Use flat regions and concise labels.

## Colors

Use DSH semantic variables for text, surfaces, borders, hover and error states.
The controller uses `--dsw-alias-label-primary`, `--dsw-alias-label-secondary`,
`--dsw-alias-bg-base` and `--dsw-alias-border-l3`. Do not replace the host theme
with fixed light colors. Primary buttons use `--dsw-alias-button-primary-fill`,
`--dsw-alias-button-primary-hover` and `--dsw-alias-label-primary-foreground`.
Scope controller header rules to that header so they cannot override button
variants or task-row backgrounds inside the workbench.

## Typography

Inherit the application font. The compact controller heading uses 15 px text;
task headings use 14–15 px, secondary task labels use 12–13 px. Render returned
Markdown through DSH’s content factory so lists and code remain readable.

## Layout

Keep workspace selection, the five primary tabs (`首页` / `主控` / `赛题` / `提交` / `出题 Beta`),
Settings and preference controls, and the task toggle in one compact header. Put `添加工作区` in the
workspace selector. Keep visited pages mounted so switching tabs preserves drafts and filters.

The conversation takes the available width. The task pane defaults to 380 px
and can be resized from 300 to 520 px by pointer or keyboard. When the content
region is 720 px wide or less, the pane overlays the conversation. Its close
action and Escape return focus to the toggle.

Challenge and submission detail drawers share a 640 px width, limited to the
viewport width. Leave room for native window controls at the top. Headings wrap;
close buttons keep their label on one line.

## Elevation & Depth

Use borders between regions. Only the narrow task overlay uses a shadow to
distinguish it from the conversation underneath.

## Components

Challenge cards open details across their non-action area. 查看详情 provides
keyboard access. The card and its buttons have independent hover states.
交给主控 sends directly to the selected workspace's verified controller. When
setup is needed, a centered DSH dialog shows the selected challenge and lets
the user choose a registered workspace and confirm. Creation and initialization
require explicit confirmation. If the controller accepts the request and opening
the conversation fails, the dialog offers to reopen it.

The compact conversation header contains a single-line task telemetry button.
It opens the Collaboration Map from another stage and returns to Chat when
activated again on the map. Its accessible label and pressed state reflect that destination; the visible pill contains only status counts and the latest caption. Session IDs stay in the heading tooltip. The header has no challenge score.
Explicit map-navigation actions always open the map. Capsule toggling retains
selection, filtering and scroll position without moving focus to the map heading.
Chat and Map remain mounted;
Map hides the native conversation without discarding its draft. The native
Trajectory option appears when available.

The map groups tasks by challenge. A compact toolbar holds the challenge title, ID, verified best score, statement, official validation, submission request and refresh actions. The controller switch offers Chat, Map and the native Trajectory when available. In the controller challenge overview, leaderboard comparison is a compact best-versus-public-SOTA strip (account-wide Starfield and full submission scorecards live under the `提交` tab). Counts describe agent tasks linked to the
current workspace controller, not platform submissions. One task may have
multiple submissions; account history stays in Submission history & scores.
Without collaboration metadata it connects
a 48 px circular controller core to 42 px worker orbs on a dot-matrix canvas.
Stage codes identify workers; their title, cleaned one-line summary and
provider/role/time/evidence telemetry sit centered below the orb. Hover or
keyboard focus reveals the full cleaned summary without selecting the worker.
Optical corner brackets appear only on selection or visible keyboard focus.
Explicit roles, dependencies and reviews use only populated planning, solving
and review columns. Directed paths connect orb boundaries and keep clear of
text; same-column paths bend into the left gutter. Compact pills label
dependencies, reviews and reported verdicts. Running orbs pulse, running and
review edges carry a dashed signal, and the controller core has a rotating
dashed ring. Reduced motion stops these animations; nodes remain stationary.
Agent-reported relationships and
verdicts remain distinct from Host execution evidence. Unlinked tasks stay
accessible; confirmed maintenance tasks live in a collapsed group below.

Selecting a worker opens its inspector in the right rail with a formatted
result, copy action, original-chat action and expandable raw notice. The rail
puts pending user decisions first, followed by the inspector, schedule and
opt-in external Codex chats. It does not repeat the map's worker lists.
Missing execution evidence is not a failed task.

The task toggle appears only on the conversation page. It resembles DSH’s
sidebar control but does not claim the native right dock’s keyboard shortcut.
Local file references in sidebar Markdown are readable and copyable; native
file opening is not available from this renderer.

## Do's and Don'ts

- Preserve DSH’s native composer, send, stop, history and model controls.
- Keep keyboard focus visible and provide a keyboard route back from settings.
- Keep raw task evidence available without making it the default presentation.
- Do not infer task success from a title or a missing result notification.
- Do not present background maintenance as competition work.

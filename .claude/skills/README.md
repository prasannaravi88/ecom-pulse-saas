# Project skills index

Active skills for ecom-pulse-saas. 18 imported from [MengTo/Skills](https://github.com/MengTo/Skills) (MIT, `agent-skills/`), plus the existing custom pieces listed below. Demos, articles and agent yaml from upstream were left out to keep the folder small.

**Precedence:** `CLAUDE.md` section 3 (design system: Plus Jakarta Sans + JetBrains Mono, `#F8F8F6` canvas, emerald / terracotta / cobalt accents) and the global rules in `~/.claude/rules/` override anything an imported skill says about fonts, colours, effects or shipping. Use the skills for method and checks, not for their demo aesthetics.

## UI and anti-slop

| Skill | Trigger |
|---|---|
| `no-ai-design-slop` | Any new or restyled UI. Run its checklist before calling a screen done. Pairs with the `non-ai-humanizer` agent. |
| `design-first-ui-prompting` | Starting a screen from a vague brief. Write the design brief before any code. |
| `image-to-code` | Given a screenshot, mock or reference image to rebuild as UI. |
| `landing-page` | Marketing or public landing pages (not the dashboard). |
| `pricing-page` | Pricing or plans page. |
| `tailwindcss` | Tailwind v4 patterns, tokens and gotchas while editing `frontend/`. |
| `css-border-gradient` | Only when a gradient border is explicitly wanted. Off by default under our design rules. |
| `animation-on-scroll` | Scroll-triggered reveals. One signature moment per page; keep reduced-motion support. |

## Video and tutorials

| Skill | Trigger |
|---|---|
| `long-video-to-short` | Cutting a long recording into vertical shorts (needs ffmpeg, whisper). |
| `short-release` | Preparing and posting a finished short. |
| `landing-page-to-tutorial` | Turning a built page or app into a narrated tutorial film. |

## Illustration (SVG, use selectively)

| Skill | Trigger |
|---|---|
| `illustration-flat` | Empty, error and onboarding states in a flat style. |
| `illustration-isometric-mono` | Architecture or pipeline diagrams in monochrome isometric. |
| `illustration-line-interior` | Line-art scenes for docs or marketing. |
| `illustration-halftone-line` | Halftone plus line art for editorial blocks. |

Each has `scripts/lint.mjs` and `scripts/render.mjs`. Keep palettes inside our tokens.

## Shipping and QA

| Skill | Trigger |
|---|---|
| `workflow-ship-change` | End of a change: screenshots, verification, commit. Project override at the top of its SKILL.md: ask before push, `security-guard` first. |
| `workflow-score-to-target` | Iterating a UI or output against a scorecard until it hits a target. |
| `workflow-progress-screenshots` | Capturing before / during / after screenshots (`scripts/capture.mjs`, `compare.py`). Complements the Playwright audit in CLAUDE.md section 5. |

## Kept as is (not in this folder)

| Item | Where | Trigger |
|---|---|---|
| `d2c_rca_framework` / `rca_engine` | `backend/app/skills/` (runtime data + engine, tested by `backend/tests/test_rca_engine.py`) | Analyst endpoint and `/check` RCA. Not a Claude Code skill; do not move it. |
| `yt-audit`, `yt-chapters`, `yt-comment`, `yt-edit`, `yt-package`, `yt-plan`, `yt-retention`, `yt-script`, `yt-seo`, `yt-shorts`, `yt-viral` | `~/.claude/skills/` (global) | YouTube channel work. `yt-shorts` picks the moments; `long-video-to-short` does the edit. `yt-package` / `yt-seo` handle title and description after `short-release`. |
| Subagents `design-craft`, `non-ai-humanizer`, `design-director`, `security-guard` | `~/.claude/agents/` | Verification gates from the global rules. |

## Pulling more skills

Source: https://github.com/MengTo/Skills (`agent-skills/ui`, `web-design`, `video-editing`, `illustration`, `workflow`; skip `3d`, `game-*`). Clone with `--depth 1` into a scratch dir, read the SKILL.md and any scripts before copying, copy without `demo/`, and add a row here. Re-apply the project override to `workflow-ship-change` if it is refreshed.

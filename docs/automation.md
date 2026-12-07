# Automated posting

[English](automation.md) · [简体中文](automation.zh-CN.md)

## Configure services first

Save an AI model in **Settings**. All models use an OpenAI-compatible interface: enter the Base URL, API Key, and model name. You can save the URL and key first, fetch the model list, then select and save a model. The system prompt is editable. Its default instructions call for conversational writing, direct statements of facts and opinions, source-based content, and no defensive language or repetition.

The plan's **Generate from trending X posts** switch determines the source workflow. When enabled, it uses the TwitterAPI.io read API Key to select X posts by keyword and engagement; no web-search key is required. When disabled, it uses the web-search service configured below. Publishing also requires connecting an X account in Settings.

The following search services are supported, each with its own saved key. Changing the dropdown only displays that service's configuration. The active service changes when you click **Save search settings**.

| Service | Official documentation |
| --- | --- |
| DeepSeek Search | [Search & Fetch](https://api-docs.deepseek.com/guides/search/index.html) |
| Tavily | [Search API](https://docs.tavily.com/documentation/api-reference/endpoint/search) |
| Exa | [Search API](https://exa.ai/docs/reference/search) |
| Brave | [LLM Context](https://api-dashboard.search.brave.com/documentation/services/llm-context) |

Saved credentials appear as masked placeholders. Saving an empty input retains the existing key. After clearing AI credentials, configure a model again before subsequent tasks can run. Fetching model lists, testing generation, and testing search request the configured services; generation and search may incur service charges.

## Create plans and schedules

Open **Automation**, create a plan, and enter the daily post count, time zone, effective dates, and keywords or content prompt. New plans start paused, with **Schedule after approval** as the default execution mode. The default time zone is `Asia/Shanghai`; other IANA time zones and `UTC` are also accepted.

**Generate from trending X posts** is off by default. When enabled, choose the last 24 hours or last 7 days, then set minimum likes and views. The defaults are 100 likes and 1000 views. Matching posts become writing sources. Generated results retain each source's author, publication time, engagement, and link for review.

| Timing option | Behavior |
| --- | --- |
| Set times | Enter times such as `10:00, 15:00, 20:00`. Their count must match the daily post count. |
| Fixed interval | Schedule from the start of the window at the configured interval in minutes. Every time must fall within that day's window. |
| Random within a window | Schedule the daily post count within the window while respecting the minimum gap. Saved times remain the same after a page refresh. |

**Create daily schedule** shows the task times for the selected date. **Generate candidates** researches, generates, and saves candidate text for future slots on that date. Both actions work while a plan is paused and do not enable it. Generated times, text, and sources are saved, so you can refresh the page and continue reviewing and approving them.

The queue displays dates and times in the plan's time zone. When rescheduling a task or approving a candidate, the input uses the browser's local time zone and the system converts it to the actual instant. You can only choose a future time on the original plan date. To move to another date, change the queue date and generate candidates again. Tasks that have not finished can be skipped manually.

While the service is running, enabled plans begin research and generation 10 minutes before the scheduled time. Automatic publishing tasks that remain unexecuted more than 2 minutes after their scheduled time are skipped to prevent a burst of catch-up posts. Pausing, editing, or archiving a plan invalidates its pending automatic tasks. Schedules already approved into Compose are managed independently; pausing or archiving the plan does not cancel them. Cancel confirmed schedules in Compose's sending queue when needed. Tasks whose sending outcome needs reconciliation are not automatically resent. The execution service must stay running; the browser can be closed.

## Content and publishing modes

| Execution mode | Behavior |
| --- | --- |
| Schedule after approval (default) | Generate candidates and add them to Compose's sending queue after manual approval. |
| Publish automatically | Publish at the scheduled time after checks pass. Enabling this mode requires confirmation. |
| Drafts only | Keep generated content in the automation execution history for preview. |

The default workflow is to select a date, click **Generate candidates**, select a task to inspect its text and sources, edit the text and sending time as needed, and click **Approve and queue**. Approved tasks show **Queued**. Repeating approval does not create a second schedule. **Open sending queue** opens Compose's **Pending** tab, where **Preview** shows the full text and source media. At the scheduled time, the task follows the normal publishing workflow. Published content is available in the publishing history.

Source images and videos are provided for research previews only. Videos have playback controls and do not autoplay. These references are separate from attachments uploaded in the editor; the system does not automatically re-upload the source post's images or videos. Source cards retain the author, publication time, engagement, and original link.

**Generation checks** records checks on the original generated content. After you edit the text, approval uses the current version and checks its length, links, and filter rules. Manually edited content is not labeled as having passed a new AI review. Content retained in **Drafts only** mode is not automatically added to Compose's draft box.

**Test run** immediately performs research, generation, and checks. It never publishes or consumes one of the day's scheduled slots. Its result can be a draft, a skipped task, or a failure, with the reason displayed. If sources are insufficient, restrictions are triggered, content is repetitive, or a service fails, the task retains that result instead of generating filler content.

**Content and filters** configures language, research time range, maximum weighted length, hashtags, body links, blocked words, excluded keywords, and prohibited topics. The maximum weighted length is 280, calculated using the workspace's publishing rules. After generation, checks cover sources, length, links, filters, writing style, and similarity to posts published in the last 7 days. Checks run again before publishing. Select a task to inspect the text, sources, check results, and failure reason. Selecting a task does not publish it.

If the initial generation fails checks, the system attempts up to two rewrites, then skips the task if it still fails. The minimum gap applies to automatic tasks, and execution also checks the account's recent publishing history. Manual posts continue to send immediately.

## Cost records

Research, AI generation, content review, and X publishing share the total budget in **Usage and budget**. **Estimated request cost** in Settings is the reservation and ledger amount for one request; it does not introduce another spending limit. Enter amounts in USD; the backend converts them to microdollars. Adjust estimates to the selected services' prices. Provider dashboards determine actual charges; the system records the configured estimates.

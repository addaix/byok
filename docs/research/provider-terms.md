# What each provider's terms allow behind an AI fuel endpoint

*Terms read on 2026-12-24. Scope: an app that takes AI through one interface (`fuel/1` or a pasted key), where each person brings their own subscription, API key or local model, on their own computer. This is a reading of public terms for design purposes. It is not legal advice.*

## Summary

**The rule tested:** each person brings their own capacity, it runs on their own computer, and nobody's subscription serves anyone else.

**Result:** that rule fits local models and, with some conditions, API keys. It does not settle subscriptions. The plans read here forbid sharing an account [8][13][15][18][35], but several also restrict which *software* may spend a plan, even when the person spending it is its owner.

The verdicts below are this document's reading of the texts, not legal advice. "Unclear" means that no text settles the case, or that two texts pull in different directions.

| Capacity | For your own use, on your own computer | In open-source software other people run locally, each on their own account | In a paid or hosted product, each person on their own account |
|---|---|---|---|
| **Claude plan** (Free, Pro, Max, Ultra) | **Allowed, by inference**, for scripts through `claude -p` or the Agent SDK, "for now" [1][2]. **Unclear** as the engine of a web page [3][4] | **Not allowed** without approval to offer the plan as the app's AI [1][5]. **Unclear** when the app only starts the person's own Claude Code [1] | As the second column. Running the unmodified Claude Code, as Claude Code, is **allowed** on conditions [1] |
| **ChatGPT plan** | **Allowed**: Sign in with ChatGPT covers "personal projects that run locally" [6] | **Allowed** through Sign in with ChatGPT [6][7] | **Needs OpenAI's approval** (interest form or waitlist) [6][7] |
| **Google AI plan** through Antigravity | **Allowed** as a headless tool. **Unclear, probably not allowed** behind an AI fuel endpoint, which looks like "a raw model proxy" [8] | As the first column. The terms do not speak of distributed software [8] | As the first column. The terms do not speak of paid products [8] |
| **GitHub Copilot plan** | **Allowed** through the Copilot SDK; the free plan is for personal use [9][10] | **Allowed**: each person authorizes with their own subscription [9] | **Probably allowed, not settled**: the SDK docs describe it, a general clause of the site policies pulls the other way [9][11] |
| **Mistral plan** | Documented, through the plan's API allowance and a key [12]. **Unclear for consumers**, whose terms leave the APIs out [13][36] | As the first column, with each person's own key. Building in Vibe itself is **not allowed** without authorization [13][14][36] | As the second column |
| **API key**: Anthropic, OpenAI, OpenRouter | **Allowed** [3][23][24] | **Allowed** while the key stays with its owner [3][23][24] | The same; **unclear** once the key is handed to the vendor's server [14][15][24] |
| **API key**: Google, Mistral | **Allowed** for professional use; **unclear for consumers** [13][25] | The same | The same, plus the question of handing over the key |
| **Local model** | **Allowed** by the licences read here, except Llama 4's multimodal models for licensees in the European Union [28][29][30][31] | The same, with notices if you ship the weights | The same; not every runtime may be bundled [20] |

xAI's terms could not be read (its site refuses automated reading), so nothing is claimed about a Grok plan. Treat any provider missing from this table as not allowed until its terms are read.

## Subscriptions, provider by provider

### Anthropic (Claude)

- **Your own scripts.** The Consumer Terms forbid access "through automated or non-human means, whether through a bot, script, or otherwise", except with an API key "or where we otherwise explicitly permit it" [15]. The Help Center implies such a permission: "when you’re signed in with your Claude plan, the Claude Agent SDK and claude -p still draw from your subscription limits" [2]. That sentence is about which limits the use counts against, so the permission is inferred. It may also change: Anthropic announced a change to this use, paused it, and says "For now, nothing has changed" [2]. The limits "assume ordinary, individual usage of Claude Code and the Agent SDK" [1]. "Ordinary" is not defined.
- **Your own web page over a local helper: unclear.** No text names this case. Two pull against it: plan usage "is designed to support ordinary use of native Anthropic applications" [3], and the Usage Policy forbids to "Resell, proxy, or otherwise provide access to Claude through unauthorized means, including services that route requests through consumer subscriptions or misrepresent the product or client being used" [4]. That clause is about giving access; whether a person can "provide access" to themselves is the open point.
- **Software that offers the plan to other people: not allowed without approval.** "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK" [5]. Also: "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users" [1]. We read both sentences as covering the case where each person uses their own plan, because they are about the developer's software and not about who pays; and as covering free and open-source software, because they make no exception for it.
- **What pulls the other way.** The Help Center says that "third-party app usage still draw from your subscription limits" [2], and that Anthropic "may at its discretion allow paid subscribers who have enabled usage credits to use certain third-party tools" [3]. So some third-party use exists and is counted. Neither sentence tells a developer that theirs is allowed. For "third-party tools", "including open-source projects", the "preferred way" is an API key or linked billing [3].
- **Running Claude Code itself is a separate case, and allowed on conditions.** A product may preinstall or run it under the Commercial Terms if the binary is unmodified and each person signs in with their own credentials, which may be "Claude subscription plan credentials" [1]. The restriction above does not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code" [1]. That covers a person using Claude Code. Whether it reaches an app that uses the person's Claude Code as its AI engine is **unclear**.
- **Never handle the login.** "developers may not collect, store, or intermediate Claude.ai credentials or session tokens" [1].
- **Where the person lives matters.** The version served in the European Economic Area and Switzerland adds: "Non-commercial use only. You agree that you will not use our Services for any commercial or business purposes" [16]. The United States version has no such sentence [15].

### OpenAI (ChatGPT)

- **The sanctioned route is Sign in with ChatGPT.** Plan usage "is available to open-source projects, personal projects that run locally, and selected private apps" [6]. The person approves the app, and can set a weekly cap for it [17].
- **Paid or hosted needs a yes from OpenAI**: "If you’re interested in offering it in a paid or remotely hosted app, complete the" interest form [7]. A closed-source app that is free and runs locally is **unclear**: one page speaks of "open-source and locally hosted apps" [7], the other of "personal projects that run locally" [6].
- **The Codex command line** also signs in with a plan ("Sign in with ChatGPT for subscription access"), but its documentation says "Use API key authentication for programmatic Codex CLI workflows" and "Don't expose Codex execution in untrusted or public environments" [37].
- **In general**, the Terms of Use forbid to "Automatically or programmatically extract data or Output" and to "make your account available to anyone else" [18].
- **A mechanical limit**: this route refuses `max_output_tokens` and `temperature` [19], so an endpoint on it cannot pass on `fuel/1`'s `maxOutputTokens`.

### Google (Antigravity, AI Studio)

- **Permitted:** "running the unmodified Antigravity harness through its supported interfaces", including "using the Antigravity CLI in headless mode", "wrapping it with a third-party user interface" and "calling it as a tool or subagent from another harness" [8].
- **Not permitted:** "repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend", using its credentials "directly within third-party software", and "sharing, pooling, or reselling individual entitlements across multiple users" [8]. An endpoint that takes a prompt from a page and returns the model's text looks to us like an inference backend. That is our interpretation, not Google's words, and it is why this document keeps the plan out from behind `fuel/1`.
- **The third-party pilot** covers only the listed coding agents, through January 9, 2027. "Using your subscription in unlisted apps, unofficial plugins, or proxies may result in permanent loss of access to this feature" [21].
- **The route that works:** the monthly credits in the Pro and Ultra plans apply to a paid Gemini API key [22].

### GitHub (Copilot)

- The Copilot SDK exists to "embed GitHub Copilot’s agentic engine into your own applications, services, and developer tools" [10]. Its OAuth method "enables your application to make Copilot API requests on behalf of users who authorize your app", and each of them needs a Copilot subscription [9].
- **When sold:** the same page lists "SaaS applications building on top of Copilot" among the uses of that method [9]. Against it, the site policies say "You will not reproduce, duplicate, copy, sell, resell or exploit any portion of the Service" without written permission [11]. The documentation reads as that permission, but no text read here says so outright.
- Copilot Free is included "for personal use" [10]. "A single login may not be shared by multiple people" [35]. The site policies forbid "excessive automated bulk activity", in a section about spam and not about Copilot [11].

### Mistral

- Pro, Max and Team plans carry two allowances, and "The API allowance covers API usage, such as calls from your own applications and third-party tools" [12]. It is spent with an API key.
- **Unclear for consumers.** Both consumer terms leave out "Mistral AI Studio and access to any of our APIs, which are limited to business customers" [13][36], while the page above gives an API allowance to Pro and Max, which individuals buy.
- **Vibe itself may not be built in.** Consumers may not "Integrate or combine the Mistral AI Products with any products you may offer or make available to third parties" without written authorization [13]; the version for other countries has the same clause [36]. The commercial terms say the same of Vibe [14].

## API keys

An app that uses the person's own key is an ordinary arrangement. Anthropic calls API keys, or linked billing, the "preferred way to access Anthropic services using third-party software" [3]. OpenRouter publishes a sign-in flow for it: "Let users bring their own OpenRouter API key and pay for their own inference" [23]. Four conditions remain.

- **Keep the key with its owner.** OpenAI forbids customers to "buy, sell, or transfer API keys from, to, or with a third party" [24], Mistral's commercial terms have the same rule [14], and Anthropic's Consumer Terms forbid sharing an "Anthropic API key" with anyone else [15]. A key that stays in the person's browser or on their computer and goes only to the provider is the safe shape. Whether pasting a key into a vendor's *server* is a "transfer" is **unclear**.
- **Gemini keys are not for consumers.** The API is "for professional or business purposes, not for consumer use" [25]. Whoever uses it "must be 18 years of age or older", and may not use it in an app "that is directed towards or is likely to be accessed by individuals under the age of 18" [25]. Separately, an app made available to people in the European Economic Area, Switzerland or the United Kingdom may use "only Paid Services" [25]. How this applies when the person supplies the key is **unclear**.
- **Reselling is separate.** Anthropic's Commercial Terms let a customer "power products and services Customer makes available to its own customers and end users", but not resell the service without approval [26]. OpenRouter forbids "reselling API access to Models or otherwise developing a competing service" [27].
- **Plan credits can fund a key.** Claude Max, Ultra and Team plans include monthly API credits, used with a key from the linked Console organization [2]; Google AI Pro and Ultra include credits for a paid Gemini key [22].

## Local models

No provider account is involved. What remains is the licence of the weights and of the program that runs them.

- **Weights.** Qwen3.5-27B and Gemma 4 are under Apache 2.0 [28][29]. Llama 4 asks whoever ships it to "prominently display “Built with Llama”" and to include the licence; companies above 700 million monthly users need a separate one [30]. Its multimodal models are not licensed to individuals or companies based in the European Union, though "This restriction does not apply to end users of a product or service that incorporates any such multimodal models" [31]. Check the licence of each checkpoint.
- **Runtimes.** Ollama's source is under the MIT licence [32]. LM Studio is for "personal and / or internal business purposes" and may not be distributed or offered as a service [20], so a person installs it themselves; a product does not bundle it.

## Limits on automated use

| Provider | The words |
|---|---|
| Anthropic | "ordinary, individual usage" [1]; automation only where permitted [15] |
| OpenAI | no programmatic extraction [18]; may not "circumvent any rate limits or restrictions" [18]; a per-app cap the person sets [17] |
| Google | headless use permitted, "a raw model proxy" not [8] |
| GitHub | no "excessive automated bulk activity" [11], a rule about spam; plan credits are the practical limit |
| Mistral | multiple accounts "to bypass rate limits or any other restrictions" are prohibited [13] |

No provider read here publishes a number of calls that counts as too many. Pace calls, cap them per page, and stop at the plan's limit instead of switching to another account.

## What changes when the software is sold

1. **ChatGPT plans move from allowed to approval needed** [6][7]. Offering a Claude plan needed approval already.
2. **Charge for the software, not for the AI.** Taking money for someone's own plan or key comes close to the resale clauses. Anthropic's wording for products that run Claude Code: "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf" [1].
3. **The seller takes on terms of its own.** Preinstalling or running Claude Code in a product requires the Commercial Terms and an unmodified binary, and the names and logos may not suggest an endorsement [1].
4. **The buyer's use may be business use**, which the European consumer version of Anthropic's terms excludes [16].
5. **Privacy duties appear** as soon as a prompt or a key passes through the seller's server. With a helper on the person's own computer, neither reaches the seller. Which duties remain is an open question (6 below).

## What this means for an endpoint

- **Offer by default:** local models, API keys kept on the person's computer (with the consumer caveat for Google and Mistral), and Sign in with ChatGPT for open-source apps.
- **Leave to the owner of the computer, for their own use:** a Claude plan through the unmodified CLI (unclear for web pages, see above). Do not ship it as a feature for other people without Anthropic's approval.
- **Leave out:** Antigravity as an inference backend, any stored plan login, and any plan shared between people.
- **Keep the policy as data, per source:** whose use it may serve, which purposes, whether pages may call it, what may be cached, and the date its terms were read. Terms change without a code change.

## The same idea beyond AI

Nothing in the pattern is specific to tokens. An app asks for a *capability* (complete this text, search the web, speak this sentence, translate, geocode), and something the person controls decides how to provide it: a subscription, a key, a free program on their computer, or a service their employer runs. The app never learns which. It gets the result, the unit it was counted in, and one of a fixed set of refusals.

Four parts carry over unchanged from `fuel/1`: a *hello* that says what is available and what it costs, a *call* tied to the asking page's origin, *caps* and a *record* on the person's side, and *refusals* as codes. Three parts differ per capability:

- **The shape of the request and the answer.** Each capability needs its own small schema: text in and audio out for speech, a query in and links out for search. One general route that calls any API would turn the endpoint into an open proxy, which the terms above single out.
- **Side effects.** Completing text twice is wasteful; sending an e-mail twice is a mistake. Capabilities that change something need a confirmation and a key that makes a repeated call harmless. Reading capabilities do not.
- **The source's own rules.** Brave's search API forbids keeping results beyond "transient storage" and passing the API on "to any third party" [33]. ElevenLabs allows only "non-commercial purposes" on its free tier, and puts its service inside someone else's product under separate terms [34]. These are entries in the per-source policy, not new code.

The approach fits where providers are interchangeable and the answer is data. It fits poorly where the value is the person's own account at one particular service, such as their mailbox or their files. OAuth already covers that case, and there is nothing to substitute.

## Questions for a lawyer

1. Does software that starts a person's own signed-in, unmodified Claude Code "route requests […] on behalf of their users" when the developer never sees the login and earns nothing from the usage?
2. Is a key pasted into a vendor's server a "transfer" under OpenAI's and Mistral's terms?
3. Who is bound by the Gemini API's "not for consumer use" when the person supplies the key and the vendor supplies the app?
4. Is the Copilot SDK documentation the written permission that GitHub's "sell, resell or exploit" clause asks for?
5. In the European Economic Area, does paid work done by a consumer-plan subscriber breach "Non-commercial use only", and does any of that reach the maker of the software they used?
6. What are a seller's data-protection duties for a helper that runs on the buyer's computer and sends prompts to a provider under the buyer's own account?

Asking the provider is also a route: Anthropic names its sales team for questions about permitted authentication [1], and OpenAI has the interest form [7].

## REFERENCES

All read on 2026-12-24. Where a page shows its own date, it is given.

1. [Claude Code Docs: Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) (no date) (read)
2. [Claude Help Center: Use the Claude Agent SDK with your Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) (October 30, 2026) (read)
3. [Claude Help Center: Log in to your Claude account](https://support.claude.com/en/articles/13189465) (read)
4. [Anthropic: Usage Policy](https://www.anthropic.com/legal/aup) (effective December 8, 2026) (read)
5. [Claude Code Docs: Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview) (no date) (read)
6. [OpenAI Cookbook: Integrating Sign in with ChatGPT in your open-source app](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt.md) (no date) (read)
7. [OpenAI: ChatGPT plan usage, overview](https://developers.openai.com/siwc/token-sharing-open-source.md) (no date) (read)
8. [Google Antigravity: Additional Terms of Service](https://antigravity.google/terms) (no date) (read)
9. [GitHub Docs: Copilot SDK authentication](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate) (no date) (read)
10. [GitHub Changelog: Copilot SDK is now generally available](https://github.blog/changelog/2026-06-02-copilot-sdk-is-now-generally-available/) (June 2, 2026) (read)
11. [GitHub: Acceptable Use Policies](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies) (no date) (read)
12. [Mistral Docs: API keys and profiles](https://docs.mistral.ai/vibe/code/cli/api-keys-profiles) (no date) (read)
13. [Mistral: Terms of Service for consumers in the European Economic Area](https://legal.mistral.ai/terms/eu-consumers-terms-of-service) (effective October 8, 2026) (read)
14. [Mistral: Commercial Terms of Service](https://legal.mistral.ai/terms/commercial-terms-of-service) (effective September 25, 2026) (read)
15. [Anthropic: Consumer Terms of Service, United States version](https://www.anthropic.com/legal/consumer-terms/US) (effective October 8, 2025) (read)
16. [Anthropic: Consumer Terms of Service, version for the European Economic Area and Switzerland](https://www.anthropic.com/legal/consumer-terms/IE) (effective October 8, 2025) (read)
17. [OpenAI Help Center: Using your ChatGPT plan in other apps and sites](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) (read)
18. [OpenAI: Terms of Use](https://openai.com/policies/terms-of-use/) (effective January 1, 2026; the European version differs) (read)
19. [OpenAI: ChatGPT plan usage, preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md) (no date) (read)
20. [LM Studio: App terms](https://lmstudio.ai/app-terms) (version of August 23, 2026) (read)
21. [Google AI Studio: Use your Google AI Ultra plan in eligible coding agents](https://aistudio.google.com/docs/google-ai-plan-in-other-apps) (pilot through January 9, 2027) (read)
22. [Google AI Studio: Google AI plans](https://aistudio.google.com/docs/google-ai-plans) (no date) (read)
23. [OpenRouter Docs: OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth) (no date) (read)
24. [OpenAI: Services Agreement](https://openai.com/policies/services-agreement/) (effective January 1, 2026) (read)
25. [Google: Gemini API Additional Terms of Service](https://aistudio.google.com/docs/terms) (effective March 23, 2026) (read)
26. [Anthropic: Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms) (effective June 17, 2025) (read)
27. [OpenRouter: Terms of Service](https://openrouter.ai/terms) (August 31, 2026) (read)
28. [Qwen3.5-27B: licence file](https://huggingface.co/Qwen/Qwen3.5-27B/raw/main/LICENSE) (read)
29. [Gemma Docs: Apache License 2.0](https://ai.google.dev/gemma/docs/gemma_4_license) (read)
30. [Meta: Llama 4 Community License Agreement](https://www.llama.com/llama4/license/) (effective April 5, 2025) (read)
31. [Meta: Llama 4 Acceptable Use Policy](https://dev.meta.ai/llama/llama4/use-policy) (no date) (read)
32. [Ollama: licence file](https://raw.githubusercontent.com/ollama/ollama/main/LICENSE) (read)
33. [Brave Search API: Terms of Service](https://api-dashboard.search.brave.com/terms-of-service) (September 1, 2026) (read)
34. [ElevenLabs: Terms of Use](https://elevenlabs.io/terms-of-use) (October 9, 2026) (read)
35. [GitHub: Terms of Service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service) (effective April 27, 2026) (read)
36. [Mistral: Terms of Service for consumers outside the European Economic Area](https://legal.mistral.ai/terms/row-consumer-terms) (effective October 12, 2026) (read)
37. [Codex: Authentication](https://learn.chatgpt.com/docs/auth) (no date) (read)

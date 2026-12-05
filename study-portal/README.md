# eLearning + Ollama AI tutor

A personal study dashboard styled after the USEK eLearning (Moodle) dashboard, with an AI tutor that runs on **Ollama** — either the free Ollama app on your own computer or Ollama Cloud.

It is a personal project: it is labelled as not affiliated with USEK, never connects to university systems, and never asks for your university password.

## What it can do

**Dashboard (Moodle look)**
- Home, Dashboard and My courses pages, with a course page for each course.
- Course overview with Moodle's filters (All / In progress / Completed / Starred / Removed from view), search, sort, and Card / List / Summary views.
- Recently accessed courses, Timeline, Calendar, Upcoming events, Latest badges and a notification bell for deadlines in the next 3 days.
- Course page: topics you can tick off (progress is calculated from them), personal notes, AI study tools and course settings.
- Edit mode switch to add, rename and delete courses. Everything is stored in your browser; you can export it from the user menu.

**AI tutor (Ollama)**
- Answers stream in word by word, with a Stop button.
- Pick the model from a list of what your Ollama has installed (or what Ollama Cloud offers).
- A separate chat for each course; the course name is given to the AI as context.
- One-click study modes: Explain step by step, Explain simply, Summarize, Quiz me, Flashcards, Exam question.
- Attach up to 3 files (8 MB each): images, text PDFs, TXT/MD/CSV and code files. Drag & drop or paste screenshots.
- Warns you when the chosen model can't read images, and tells you the exact `ollama pull` command when a model is missing.
- Markdown answers (headings, lists, tables, code blocks with a Copy button), Copy and Regenerate buttons.
- Password-protected: the chat only works after you unlock it.

## Run it on your computer with the Ollama app (free, private)

1. Install Node.js 22 (or 24): https://nodejs.org
2. Install Ollama: https://ollama.com/download and open it.
3. Download a model that can read images (about 3 GB):

   ```powershell
   ollama pull gemma3
   ```

   Smaller PC? Try `gemma3:1b` (text only) or `llama3.2`. Stronger PC? `gemma3:12b` or `qwen2.5vl`.
4. In this folder, copy `.env.example` to `.env` and set a `CHAT_PASSWORD` of at least 16 characters. Keep `OLLAMA_HOST=http://127.0.0.1:11434`.
5. Install and start:

   ```powershell
   npm ci
   npm start
   ```

6. Open http://localhost:3000, click **Ask AI**, enter your password.

## Free public link from your PC (npm run share)

Uses the free Ollama app on your computer and gives you a public https link through a free Cloudflare tunnel. Your PC must stay on with the window open.

1. Do the steps above (Ollama, `ollama pull gemma3`, `.env`, `npm ci`).
2. Install the tunnel tool once:

   ```powershell
   winget install Cloudflare.cloudflared
   ```

3. Start everything:

   ```powershell
   npm run share
   ```

4. Open the **Public link** it prints (https://....trycloudflare.com). The link changes every time you restart. Press Ctrl+C to stop.

## Free AI on the Render website (Google Gemini free tier)

A Render server can't reach the Ollama app on your laptop, and Ollama Cloud needs a paid plan. For a free AI directly on the website, use the Gemini API free tier. It reads images too, and also offers Google's Gemma models (the same family as `gemma3` in Ollama).

1. Get a free key at https://aistudio.google.com/apikey (sign in with a Google account → **Create API key**).
2. In Render → your service → **Environment**, set:

   | Variable | Value |
   |---|---|
   | `AI_PROVIDER` | `gemini` |
   | `AI_API_KEY` | your Gemini key |
   | `CHAT_PASSWORD` | your password, 16+ characters |
   | `NODE_ENV` | `production` |

   Leave `AI_MODEL` empty to use a free Flash model automatically; any model from the list in the assistant can be picked.
3. Save. Render restarts the site; the assistant shows **Google Gemini (free tier) · connected**.

Notes: free tiers have daily and per-minute limits (you'll see "Free limit reached" — wait a minute or pick another model). Google may use free-tier prompts to improve its products, so don't send private documents. Other free options: `AI_PROVIDER=groq` (key at console.groq.com/keys, fast, text only) or `AI_PROVIDER=openrouter` (key at openrouter.ai/keys, only free models are listed).

## Run it on Render with Ollama Cloud (paid)

1. Create an API key at https://ollama.com/settings/keys.
2. On Render: New + → Web Service → connect the GitHub repo. Build command `npm ci`, start command `npm start`, health check `/healthz`.
3. Environment variables:

   | Variable | Value |
   |---|---|
   | NODE_ENV | production |
   | NODE_VERSION | 22.16.0 |
   | CHAT_PASSWORD | your own password, 16+ characters |
   | OLLAMA_API_KEY | your Ollama key |
   | OLLAMA_MODEL | a cloud model, e.g. gemma4:31b |

   Type the secret values in the Render dashboard only. **Never put them in `render.yaml` or any file in GitHub.** `render.yaml` uses `sync: false`, which makes Render ask you for them.

## Settings (`.env` or Render environment)

| Variable | Meaning | Default |
|---|---|---|
| `CHAT_PASSWORD` | Password to unlock the AI (required, 16+ characters) | — |
| `AI_PROVIDER` | `ollama`, `gemini`, `groq`, `openrouter` or `openai` | `ollama` |
| `AI_API_KEY` | Key for Gemini / Groq / OpenRouter | — |
| `AI_MODEL` | Default model for those providers | picked from the list |
| `AI_BASE_URL` | Only for `AI_PROVIDER=openai` (any OpenAI-compatible API) | — |
| `OLLAMA_HOST` | Where Ollama runs | local app, or Ollama Cloud when a key is set |
| `OLLAMA_API_KEY` | Ollama Cloud key | — |
| `OLLAMA_MODEL` | Default model | `gemma3` local / `gemma4:31b` cloud |
| `OLLAMA_NUM_CTX` | Context window in tokens (longer documents need more) | 8192 |
| `OLLAMA_KEEP_ALIVE` | Keep the model loaded between questions | 15m |
| `OLLAMA_TIMEOUT_SECONDS` | Give up after this long | 300 |

## Troubleshooting

- **"Could not reach Ollama"**: open the Ollama app (or run `ollama serve`), then press *Try again* in the assistant.
- **"Model is not installed"**: run the `ollama pull …` command shown in the message.
- **"cannot read images"**: choose a vision model such as `gemma3`, `llava`, `qwen2.5vl` or `llama3.2-vision`.
- **Slow answers locally**: use a smaller model, or lower `OLLAMA_NUM_CTX`. The first answer is slower because the model is loading.
- **Scanned PDF has no text**: take screenshots of the pages and attach them as images.
- **Locked out after wrong passwords**: wait 15 minutes.

## Tests

```powershell
npm test
```

Runs the server against a fake Ollama and a fake Gemini-style API (nothing is sent to the internet).

## Privacy

- Courses, notes, events and badges stay in your browser (localStorage).
- Chats are kept in server memory for up to 4 hours and are cleared by *New chat*, *Lock*, or a server restart.
- With the local Ollama app, questions and files never leave your computer. With Ollama Cloud, Gemini, Groq or OpenRouter they are sent to that service.

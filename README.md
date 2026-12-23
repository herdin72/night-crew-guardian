# night-crew

Night crew for solo maintainers: Scout + Scribe Omega agents watching a small repo overnight, built with Tirion, SonarQube-gated, and honest morning reports.

## Features

- **Scout & Scribe Omega Agents**: Autonomous overnight monitoring and task management.
- **Crash-Safe Checkpoints**: Reliable runs with persistent state stored in `runs/state.json`.
- **Pull-The-Plug**: Safe stopping mechanism.
- **Tirion & SonarQube Gated**: Tirion fixes gated by SonarQube analysis.
- **Morning Report**: Clean, honest daily reports on crew activities.

## Prerequisites

- Node.js >= 22.18.0
- `GEMINI_API_KEY` environment variable configured.

## How to Run

1. Install dependencies:
   ```bash
   npm install
   ```

2. Set your API key:
   ```bash
   export GEMINI_API_KEY=your_api_key_here
   ```

3. Run a single crew cycle:
   ```bash
   npm run once
   ```

4. Start the crew daemon:
   ```bash
   npm start
   ```

5. Generate and view the morning report:
   ```bash
   npm run report
   ```

6. Run tests:
   ```bash
   npm test
   ```

## License

MIT

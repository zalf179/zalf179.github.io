# Rizal's 3D Portfolio

A React and Three.js portfolio set in an interactive outdoor scene.

## Requirements

- Node.js 22 or newer
- npm

## Run locally

```sh
npm ci
npm run dev
```

Vite prints the local URL in the terminal.

## Production build

```sh
npm run build
npm run preview
```

The production site is generated in `dist/`.

## GitHub Pages deployment

GitHub Actions builds the Vite project and deploys `dist/` to GitHub Pages. In the repository, set **Settings > Pages > Build and deployment > Source** to **GitHub Actions**. Pushes to `main` trigger deployment; the workflow can also be started manually from the Actions tab.

## Controls

- Drag to look around and click the computer to open its desktop.
- Use the Walk button for optional first-person movement.
- On mobile, tap the loading prompt to enter; a PC gives the best experience.

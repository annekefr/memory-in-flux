# Memory in Flux
A small Node.js website where visitors upload images and their visits alter the shared, current version of each image.

## Run it in VS Code

1. Install Node.js 20 or newer.
2. Open this folder in VS Code.
3. In the integrated terminal, run `npm install`.
4. Run `npm start`.
5. Open [http://localhost:3000](http://localhost:3000).

For automatic server restarts while editing, run `npm run dev` instead.

## Deploy on Render

1. In the Render Dashboard, choose **New + → Web Service** and connect `annekefr/memory-in-flux`.
2. Choose the `main` branch and the **Node** runtime.
3. Set the build command to `npm install` and the start command to `npm start`.
4. Choose a service plan and deploy. Render will provide a public `onrender.com` URL when the build finishes.

The app stores uploaded images, comments, and visit data in `data/`. Render's filesystem is temporary unless you attach a persistent disk. To keep archive data across deploys and restarts, attach a disk mounted at `/opt/render/project/src/data`; persistent disks require an eligible paid service. Without a disk, the app can run for a demo, but archive changes may be lost on redeploy or restart.

## What happens to an image

- **Time looking** gradually lowers its pixel resolution.
- **Pointer position** is recorded relative to the viewing area and changes the image's stored dimensions when the visit ends.
- **Time of viewing** seeds a random set of pixel color changes.
- The server applies these changes to the current shared image file. The next visitor starts from that changed version.

Each visit record stores its timestamp, duration, and sampled pointer positions in `data/archive.json`. The current images are stored in `data/images/`. Those folders are local to this computer and are ignored by Git.

## Before putting it on the public internet

This is a local prototype. Its image files and visit records live on the server's disk, so a public deployment needs persistent shared storage and a database. The server also queues changes for each image so concurrent visits don't overwrite one another. The page tells visitors what it records while an image is open.

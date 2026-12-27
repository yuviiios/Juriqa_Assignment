const fs = require("node:fs");
const path = require("node:path");

// Railway mounts the volume as root after the image is built. Give the app
// write access to its data directories before dropping privileges.
if (process.getuid?.() === 0) {
  const mount = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (mount) {
    if (!path.isAbsolute(mount) || path.resolve(mount) === "/") {
      throw new Error("Invalid volume mount path");
    }
    for (const folder of ["", "uploads", "metadata", "history"]) {
      const directory = path.join(mount, folder);
      fs.mkdirSync(directory, { recursive: true });
      if (!fs.lstatSync(directory).isDirectory()) throw new Error("Invalid data directory");
      fs.chownSync(directory, 1000, 1000);
    }
  }
  process.setgroups([]);
  process.setgid(1000);
  process.setuid(1000);
}

// Next reads PORT directly from the environment.
process.argv.splice(2, process.argv.length, "start", "-H", "0.0.0.0");
require("next/dist/bin/next");

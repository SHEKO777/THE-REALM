// QA-only: launches the visible Chrome used for browser evidence, keeping the
// isolated profile (already logged into the QA app). Node spawn passes the
// non-ASCII workspace path correctly on Windows.
import { spawn } from "node:child_process";
import path from "node:path";

const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const profile = path.resolve("qa/chrome-profile-phase291");
const child = spawn(
  chrome,
  [
    "--remote-debugging-port=9223",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-session-crashed-bubble",
    "--window-size=1264,805",
    "--window-position=80,60",
    "http://localhost:5174/map",
  ],
  { detached: true, stdio: "ignore" },
);
child.unref();
console.log("launched chrome pid", child.pid, "profile", profile);

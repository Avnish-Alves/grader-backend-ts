// src/server.ts
import * as dotenv from "dotenv";
dotenv.config();

import express, { Request, Response } from "express";
import crypto from "crypto";
import { Octokit } from "@octokit/rest";
import jwt from "jsonwebtoken";

// Read envs (APP_PRIVATE_KEY may contain escaped \n)
const rawAppPrivateKey = process.env.APP_PRIVATE_KEY || "";
// Convert literal "\n" sequences into newlines if needed
const NORMALIZED_APP_PRIVATE_KEY = rawAppPrivateKey.includes("\\n")
  ? rawAppPrivateKey.replace(/\\n/g, "\n")
  : rawAppPrivateKey;

const APP_ID = process.env.APP_ID;
const APP_PRIVATE_KEY = NORMALIZED_APP_PRIVATE_KEY;
const GRADER_OWNER = process.env.GRADER_OWNER;
const GRADER_REPO = process.env.GRADER_REPO;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;
const BACKEND_TOKEN = process.env.BACKEND_TOKEN;

if (!APP_ID || !APP_PRIVATE_KEY || !GRADER_OWNER || !GRADER_REPO || !WEBHOOK_SECRET || !BACKEND_TOKEN) {
  console.error("Missing envs:", {
    APP_ID: !!APP_ID,
    APP_PRIVATE_KEY: !!APP_PRIVATE_KEY,
    GRADER_OWNER: !!GRADER_OWNER,
    GRADER_REPO: !!GRADER_REPO,
    WEBHOOK_SECRET: !!WEBHOOK_SECRET,
    BACKEND_TOKEN: !!BACKEND_TOKEN,
  });
  throw new Error("Missing required environment variables");
}

const WORKFLOW_FILE = "grade-student.yml";

const app = express();
app.use(
  express.json({
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// Verify GitHub webhook signature
function verifySignature(req: any): boolean {
  if (!WEBHOOK_SECRET) return true; // skip if not set (dev)
  const sig = req.headers["x-hub-signature-256"] as string;
  if (!sig) return false;
  const hmac = crypto.createHmac("sha256", WEBHOOK_SECRET);
  hmac.update(req.rawBody);
  const expected = "sha256=" + hmac.digest("hex");
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

// Create App JWT
function createAppJwt(): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iat: now - 60,
    exp: now + 600,
    iss: APP_ID,
  };
  // jwt.sign returns string | Buffer, cast to string
  return jwt.sign(payload as jwt.JwtPayload, APP_PRIVATE_KEY as string, { algorithm: "RS256" }) as string;
}

// Given an Octokit authenticated as the App (via JWT), find installation id that includes the repo
async function findInstallationIdForRepo(octokitApp: Octokit, studentRepoFull: string): Promise<number | null> {
  // studentRepoFull is 'owner/repo'
  const [studentOwner, studentRepo] = studentRepoFull.split("/");

  // Use the REST endpoint to list app installations
  const installsResp = await octokitApp.request("GET /app/installations");
  const installs = installsResp.data as any[];

  for (const inst of installs) {
    try {
      // List repositories accessible to this installation
      const reposResp = await octokitApp.request("GET /installation/repositories", {
        installation_id: inst.id,
      });

      const repos = reposResp.data?.repositories ?? [];
      // search for matching repo
      if (repos.some((r: any) => r.full_name === studentRepoFull || (r.owner?.login === studentOwner && r.name === studentRepo))) {
        return inst.id;
      }
    } catch (err) {
      // ignore installations that we can't list repos for and continue
      
    }
  }
  return null;
}

// Webhook for push events
app.post("/webhook", async (req: Request, res: Response) => {
  try {
    if (!verifySignature(req)) return res.status(401).send("Bad signature");
    const event = req.headers["x-github-event"];
    if (event !== "push") return res.status(200).send("Ignored");

    const repo = (req.body.repository.full_name as string) || "";
    const commit = (req.body.after as string) || "";

    // 1) Create JWT as App
    const appJwt = createAppJwt();
    const octokitApp = new Octokit({ auth: appJwt });

    // 2) Find installation that has access to the student repo
    const installationId = await findInstallationIdForRepo(octokitApp, repo);
    if (!installationId) {
      console.error("No installation found for repo:", repo);
      return res.status(500).send("No installation found for repo");
    }

    // 3) Create installation access token (short-lived)
    const tokenRes = await octokitApp.request("POST /app/installations/{installation_id}/access_tokens", {
      installation_id: installationId,
      permissions: { contents: "read", actions: "write" },
    });

    const installToken = tokenRes.data.token as string;
    if (!installToken) throw new Error("Could not create installation token");

    // 4) use installation token to dispatch grader workflow (on grader repo)
    const graderClient = new Octokit({ auth: installToken });

    await graderClient.actions.createWorkflowDispatch({
      owner: GRADER_OWNER!,
      repo: GRADER_REPO!,
      workflow_id: WORKFLOW_FILE,
      ref: "main",
      inputs: {
        student_repo: repo,
        commit,
        project_id: "calc-ts-001",
      },
    });

    res.send("✅ Grading dispatched");
  } catch (err: any) {
    console.error("Webhook handling error:", err);
    res.status(500).send("Error dispatching grader workflow");
  }
});

// Callback for results.json
app.post("/grade-callback", (req: Request, res: Response) => {
  const auth = req.headers.authorization || "";
  if (auth !== `Bearer ${BACKEND_TOKEN}`) {
    return res.status(403).send("Forbidden");
  }

  console.log("📥 Grading result received:");
  console.log(JSON.stringify(req.body, null, 2));

  // TODO: save to DB, notify student, etc.
  res.send("Result stored");
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Backend running at http://localhost:${PORT}`);
});

import { readFileSync } from "node:fs";

const inventory = JSON.parse(readFileSync("infra/gcp/project-inventory.json", "utf8"));
const approved = new Set(inventory.projects.map((project) => project.projectId));
const candidates = new Set(inventory.unverifiedCandidates.map((project) => project.projectId));

if (inventory.governance.singleSourceOfTruth !== "infra/gcp/project-inventory.json") {
  throw new Error("Unexpected GCP inventory source-of-truth path.");
}
if (approved.size !== inventory.projects.length) {
  throw new Error("Duplicate project IDs in approved inventory.");
}
if ([...approved].some((id) => candidates.has(id))) {
  throw new Error("A project cannot be both approved and an unverified candidate.");
}
for (const project of inventory.projects) {
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project.projectId)) {
    throw new Error(`Invalid GCP project ID format: ${project.projectId}`);
  }
  if (project.deploymentAllowed !== false) {
    throw new Error(`Deployment must remain disabled until live verification: ${project.projectId}`);
  }
}
for (const candidate of inventory.unverifiedCandidates) {
  if (candidate.deploymentAllowed !== false || candidate.status !== "unverified_candidate") {
    throw new Error(`Unverified candidate is not fail-closed: ${candidate.projectId}`);
  }
}

const references = [
  "README.md",
  "docs/identity-implementation.md",
  "cloudbuild-deploy.yml",
  "cloudbuild-deploy-production.yml",
  "k8s/deployment.yml"
];
const knownIds = new Set([...approved, ...candidates]);
const problems = [];

for (const path of references) {
  const source = readFileSync(path, "utf8");
  const found = source.match(/\b[a-z][a-z0-9-]{4,28}[a-z0-9]\b/g) ?? [];
  for (const id of found) {
    if ((id.startsWith("driven-crawler-") || id === "dune-sub-core-prod") && !knownIds.has(id)) {
      problems.push(`${path}: project ID ${id} is not in the inventory`);
    }
  }
  for (const projectId of approved) {
    if (source.includes(projectId)) continue;
    if (path === "k8s/deployment.yml" && projectId === "dune-sub-core-prod") continue;
  }
}
if (problems.length) {
  throw new Error(problems.join("\n"));
}
console.log("GCP project inventory validation passed (exact IDs; unverified candidates remain blocked).");

import fs from "node:fs";

const fail = (message) => {
  console.error(`GCP RELEASE BLOCKED: ${message}`);
  process.exit(1);
};
const inventory = JSON.parse(fs.readFileSync("infra/gcp/project-inventory.json", "utf8"));
const env = process.env;
const organization = inventory.organization;
const build = inventory.projects.find((p) => p.role === "shared-build-and-organizational-replica");
const production = inventory.projects.find((p) => p.role === "primary-production");

if (!organization?.organizationId || !/^\d{6,}$/.test(String(organization.organizationId))) {
  fail("DuneSub numeric organization ID is missing or invalid.");
}
if (organization.status !== "verified" || !organization.verificationEvidence?.reference || !organization.verifiedAt) {
  fail("Organization ancestry and ownership lack an administrator-recorded verification reference and timestamp.");
}
for (const [label, project] of [["build", build], ["production", production]]) {
  if (!project) fail(`Inventory has no ${label} project entry.`);
  const evidence = project.verificationEvidence;
  if (project.status !== "verified" || !/^\d{6,}$/.test(String(project.projectNumber ?? "")) ||
      project.parentOrganizationId !== String(organization.organizationId) ||
      !evidence?.reference || !project.verifiedAt) {
    fail(`${label} project ID, project number, organization ancestry or evidence is not verified.`);
  }
}
if (production.deploymentAllowed !== true) fail("Production deploymentAllowed must be explicitly true in the reviewed inventory.");
if (build.projectId !== "driven-crawler-502217f6" || build.region !== "europe-west1") {
  fail("Build enclave does not match the canonical project ID and region.");
}
if (production.projectId !== "dune-sub-core-prod" || production.region !== "europe-west3" ||
    production.gke?.cluster !== "dune-sub-vpc-cluster" || production.gke?.location !== "europe-west3") {
  fail("Production enclave does not match the canonical project, region and cluster.");
}
if (inventory.unverifiedCandidates?.some((p) => p.deploymentAllowed !== false || p.projectId === build.projectId || p.projectId === production.projectId)) {
  fail("An unverified candidate is enabled or overlaps an approved project.");
}
const expected = {
  GCP_BUILD_PROJECT_ID: build.projectId,
  GCP_BUILD_REGION: build.region,
  GCP_PROD_PROJECT_ID: production.projectId,
  GCP_PROD_REGION: production.region,
  GKE_CLUSTER: production.gke.cluster,
  GKE_NAMESPACE: "default",
  GKE_DEPLOYMENT: "plammih",
  GKE_CONTAINER: "plammih",
  PROD_HEALTH_URL: "https://dunesub.de/healthz"
};
for (const [key, value] of Object.entries(expected)) {
  if (env[key] !== value) fail(`${key} must exactly equal the approved inventory target (${value}).`);
}
console.log("GCP organization and production enclave release gate passed.");

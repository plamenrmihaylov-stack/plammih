import Ajv from 'ajv';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const schemaPath = new URL('../config/business-policy.schema.json', import.meta.url);
const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
const validate = new Ajv({ allErrors: true, strict: true }).compile(schema);

export function validateBusinessPolicy(policy) {
  const valid = validate(policy);
  return {
    valid,
    errors: (validate.errors ?? []).map(error => ({ ...error })),
  };
}

export async function validateBusinessPolicyFile(filePath) {
  const content = await readFile(filePath, 'utf8');
  let policy;
  try {
    policy = JSON.parse(content);
  } catch (error) {
    throw new Error(`Invalid JSON in ${filePath}: ${error.message}`);
  }

  const result = validateBusinessPolicy(policy);
  if (!result.valid) {
    const details = result.errors
      .map(error => `${error.instancePath || '/'} ${error.message}`)
      .join('\n');
    throw new Error(`Business policy validation failed for ${filePath}:\n${details}`);
  }
  return result;
}

async function main() {
  const filePath = process.argv[2] ?? 'config/business-policy.example.json';
  await validateBusinessPolicyFile(filePath);
  console.log(`PASS: ${filePath} conforms to the business policy schema.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

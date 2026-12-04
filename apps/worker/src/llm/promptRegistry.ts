import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface LoadedPrompt {
  name: string;
  version: string;
  content: string;
  contentHash: string;
  filePath: string;
}

const promptCache = new Map<string, LoadedPrompt>();

function resolvePromptsDir(): string {
  const envDir = process.env.PROMPTS_DIR?.trim();
  if (envDir && fs.existsSync(envDir)) {
    return envDir;
  }

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'prompts'),
    path.resolve(process.cwd(), '../../prompts'),
    path.resolve(__dirname, '../../../../prompts'),
    path.resolve(__dirname, '../../../prompts'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return candidates[0]!;
}

export function loadPrompt(name: string, version: string): LoadedPrompt {
  const cacheKey = `${name}:${version}`;
  const cached = promptCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const promptsDir = resolvePromptsDir();
  const filePath = path.join(promptsDir, `${name}.${version}.md`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Prompt file not found: ${filePath}`);
  }

  const content = fs.readFileSync(filePath, 'utf8').trim();
  const contentHash = crypto.createHash('sha256').update(content).digest('hex');

  const loaded: LoadedPrompt = {
    name,
    version,
    content,
    contentHash,
    filePath,
  };
  promptCache.set(cacheKey, loaded);
  return loaded;
}

export function clearPromptRegistryCache(): void {
  promptCache.clear();
}

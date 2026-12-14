export function findSecretLikeViteEnvNames(
  env: Record<string, string | undefined>,
): string[];

export function assertNoSecretViteEnv(options: {
  mode: string;
  command?: string;
  env: Record<string, string | undefined>;
  processEnv?: Record<string, string | undefined>;
}): void;

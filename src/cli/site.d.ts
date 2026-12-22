// The version, and the web page's files by path, packed into the single-file CLI by scripts/build.ts.
declare module "virtual:site" {
  export const VERSION: string;
  export const SITE: Record<string, { type: string; text: string } | undefined>;
}

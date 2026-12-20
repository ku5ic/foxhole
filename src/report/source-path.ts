import path from "node:path";

// A source file relative to the working directory, or null when it sits outside it, as in a
// report written in another directory. The audit verified it inside the directory it ran in.
function relativeSourcePath(file: string): string | null {
  const relative = path.relative(process.cwd(), file);
  const outside = relative === "" || relative.startsWith("..") || path.isAbsolute(relative);
  return outside ? null : relative;
}

export { relativeSourcePath };

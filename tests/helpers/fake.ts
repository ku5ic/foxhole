// A stand-in for a large engine type, such as a Playwright Page or a Lighthouse result, built
// from the members a test uses; only member names are checked. The one type assertion tests
// make, and ESLint exempts this file.
function fake<T>(members: { [K in keyof T]?: unknown }): T {
  return members as T;
}

export { fake };

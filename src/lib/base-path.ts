// Next.js prefixes Link and router navigation, but not fetch or native forms.
export function withBasePath(path: `/${string}`) {
  return (process.env.NEXT_PUBLIC_BASE_PATH ?? "") + path;
}

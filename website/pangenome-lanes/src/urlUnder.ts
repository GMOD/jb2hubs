export function isUnder(value: string, root: string) {
  const allowed = new URL(root)
  const url = URL.canParse(value) ? new URL(value) : undefined
  return (
    url?.origin === allowed.origin &&
    !url.username &&
    !url.password &&
    url.pathname.startsWith(allowed.pathname)
  )
}

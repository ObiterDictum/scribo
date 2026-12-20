export function cn(
  ...inputs: Array<string | false | null | undefined | Record<string, boolean>>
): string {
  const classes: string[] = []
  for (const input of inputs) {
    if (!input) continue
    if (typeof input === 'string') {
      classes.push(input)
      continue
    }
    for (const [className, enabled] of Object.entries(input)) {
      if (enabled) classes.push(className)
    }
  }
  return classes.join(' ')
}

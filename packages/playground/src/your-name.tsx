import { useEffect, useState } from 'react'

/** Whoever is using this computer. Their name goes on what they save. */
export function YourName({
  person,
  onChange,
}: {
  readonly person: { readonly name: string } | null
  onChange(name: string): void
}) {
  const saved = person?.name ?? ''
  const [name, setName] = useState(saved)
  useEffect(() => setName(saved), [saved])

  function finish() {
    const next = name.trim()
    if (next === '') setName(saved)
    else if (next !== saved) onChange(next)
  }

  return (
    <label className="pg-author-picker">
      <span className="pg-author-label">Your name</span>
      <input
        className="pg-author-name"
        autoComplete="name"
        maxLength={100}
        placeholder="Not set"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onBlur={finish}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') setName(saved)
        }}
      />
    </label>
  )
}

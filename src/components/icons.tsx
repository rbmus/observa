import { iconPaths } from './iconPaths'

export type IconName = keyof typeof iconPaths

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      style={{ display: 'inline-block', verticalAlign: 'middle', flexShrink: 0 }}
      aria-hidden="true"
    >
      {iconPaths[name].map((path, index) => <path key={index} d={path} />)}
    </svg>
  )
}

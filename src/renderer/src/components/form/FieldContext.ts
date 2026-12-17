import { createContext, useContext } from 'react'

export interface FieldContextValue {
  labelId: string
  required: boolean
}

export const FieldContext = createContext<FieldContextValue | undefined>(undefined)

export function useFieldLabel(): string | undefined {
  return useContext(FieldContext)?.labelId
}

export function useFieldRequired(): boolean {
  return useContext(FieldContext)?.required ?? false
}

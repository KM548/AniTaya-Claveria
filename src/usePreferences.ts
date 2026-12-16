import { useState } from "react";

export function usePreferences<T>(key: string, fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved ? JSON.parse(saved) as T : fallback;
    } catch (error) {
      console.warn(`Could not read saved preference "${key}".`, error);
      return fallback;
    }
  });
  const update = (next: T) => {
    setValue(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch (error) {
      console.warn(`Could not save preference "${key}".`, error);
    }
  };
  return [value, update];
}

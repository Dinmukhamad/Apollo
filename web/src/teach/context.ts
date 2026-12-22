import { useOutletContext } from 'react-router';
import type { Course } from '../api/client';

export interface Teach {
  course: Course;
  setCourse: (change: Course | ((course: Course) => Course)) => void;
  /** Короткое сообщение внизу экрана, при удалении — с возвратом. */
  notify: (text: string, undo?: () => void) => void;
}
export const useTeach = () => useOutletContext<Teach>();

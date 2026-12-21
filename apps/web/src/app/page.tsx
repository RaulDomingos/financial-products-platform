import { redirect } from 'next/navigation';

/** The authenticated area decides whether the visitor needs to sign in first. */
export default function HomePage(): never {
  redirect('/app');
}

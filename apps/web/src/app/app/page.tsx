import type { Metadata } from 'next';
import { Welcome } from '@/components/app/welcome';

export const metadata: Metadata = { title: 'Home' };

export default function AppHomePage() {
  return <Welcome />;
}

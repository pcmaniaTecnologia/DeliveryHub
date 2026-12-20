import type {Metadata} from 'next';
import { ChristmasBanner } from '../components/christmas-banner';
import './globals.css';
import { Toaster } from '@/components/ui/toaster';
import { FirebaseClientProvider } from '@/firebase/client-provider';
import { ImpersonationProvider } from '@/context/impersonation-context';

export const metadata: Metadata = {
  title: 'DeliveryHub',
  description: 'A solução SaaS completa para o seu negócio de delivery.',
  icons: {
    icon: '/logo.png?v=3',
    apple: '/logo.png?v=3',
  },
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'DeliveryHub',
  },
};

export const viewport = {
  themeColor: '#1fb6e5',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body className="font-body antialiased">
        <ChristmasBanner />
        <FirebaseClientProvider>
          <ImpersonationProvider>
            {children}
          </ImpersonationProvider>
        </FirebaseClientProvider>
        <Toaster />
      </body>
    </html>
  );
}

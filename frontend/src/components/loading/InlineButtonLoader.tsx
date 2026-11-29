import React from 'react';
import { Loader2 } from 'lucide-react';

interface InlineButtonLoaderProps {
  loading: boolean;
  loadingText?: string;
  children: React.ReactNode;
  iconClassName?: string;
}

export const InlineButtonLoader: React.FC<InlineButtonLoaderProps> = ({
  loading,
  loadingText,
  children,
  iconClassName = 'w-3.5 h-3.5'
}) => {
  if (!loading) {
    return <>{children}</>;
  }

  return (
    <>
      <Loader2 className={`${iconClassName} animate-spin shrink-0`} aria-hidden="true" />
      {loadingText ? <span>{loadingText}</span> : children}
    </>
  );
};

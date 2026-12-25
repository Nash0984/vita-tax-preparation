declare module 'react-helmet-async' {
  import type { ComponentType, PropsWithChildren } from 'react';

  type HelmetComponent = ComponentType<
    PropsWithChildren<Record<string, unknown>>
  >;

  export const Helmet: HelmetComponent;
  export const HelmetProvider: HelmetComponent;
}

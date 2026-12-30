declare module '@grafana/data' {
  export class AppPlugin {
    setRootPage(component: import('react').ComponentType): this;
  }
}
declare module '@grafana/runtime' {
  export function getBackendSrv(): {
    get<T>(url: string): Promise<T>;
    post(url: string, body: unknown): Promise<unknown>;
  };
}

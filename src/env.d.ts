interface ImportMetaEnv {
  /** OAuth client id for Google Drive sync; see .env.example. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}

// The File System Access API parts the folder sync uses; not yet in TypeScript's DOM types.
interface FileSystemHandlePermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

interface FileSystemHandle {
  queryPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
  requestPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
}

interface Window {
  showDirectoryPicker?(options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: string;
  }): Promise<FileSystemDirectoryHandle>;
}

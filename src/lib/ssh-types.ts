export type SshAuthType = 'agent' | 'key' | 'password'

export type SshConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'verifying_host_key'
  | 'bootstrapping'
  | 'ready'
  | 'reconnecting'
  | 'error'

export type SshSecretStorageMode = 'encrypted' | 'memory'

export type SshExecutionTarget = {
  type: 'ssh'
  hostId: string
  remotePath: string
}

export type SshRemoteInfo = {
  type: 'ssh'
  hostId: string
  hostName: string
  host: string
  port: number
  username: string
  remotePath: string
  readOnly?: boolean
  disallowYolo?: boolean
  forwardLocalApi?: boolean
}

export type SshHostProfile = {
  id: string
  name: string
  host: string
  port: number
  username: string
  authType: SshAuthType
  privateKeyPath?: string
  hasSavedSecret?: boolean
  secretStorageMode?: SshSecretStorageMode
  jumpHostId?: string
  defaultRemotePath?: string
  autoInstallRuntime?: boolean
  readOnly?: boolean
  disallowYolo?: boolean
  forwardLocalApi?: boolean
  createdAt: string
  updatedAt: string
}

export type SshHostInput = {
  name?: string
  host: string
  port?: number
  username: string
  authType: SshAuthType
  privateKeyPath?: string
  password?: string
  passphrase?: string
  clearSecret?: boolean
  jumpHostId?: string
  defaultRemotePath?: string
  autoInstallRuntime?: boolean
  readOnly?: boolean
  disallowYolo?: boolean
  forwardLocalApi?: boolean
}

export type SshHostStatusLog = {
  ts: number
  message: string
}

export type SshHostStatus = {
  hostId: string
  status: SshConnectionState
  phase: string
  error: string | null
  errorCode: string | null
  connectedAt: number | null
  lastPingAt: number | null
  reconnectAttempt: number
  daemon: {
    hash: string
    pid: number | null
    transport: 'uds' | 'tcp'
    reused: boolean
  } | null
  systemInfo: {
    platform: string
    arch: string
    hostname: string
    homedir: string
    username: string
    shell: string
    nodeVersion: string
    pathStyle: 'posix' | 'win32'
    tools?: {
      git?: string | null
      rg?: string | null
      python3?: string | null
    }
  } | null
  logs: SshHostStatusLog[]
}

export type SshHostKeyChallenge = {
  challengeId: string
  hostId: string
  hostName: string
  host: string
  port: number
  keyType: string
  fingerprint: string
  createdAt: number
}

export type SshConfigImportCandidate = {
  alias: string
  name: string
  host: string
  port: number
  username: string
  authType: SshAuthType
  privateKeyPath?: string
  proxyJumpAlias?: string
}

export type SshRemoteDirectoryListing = {
  hostId: string
  currentPath: string
  parentPath: string | null
  homedir: string
  directories: Array<{ name: string; path: string }>
}

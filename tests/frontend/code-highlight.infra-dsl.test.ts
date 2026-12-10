import { describe, expect, it } from 'vitest'

import { colored, expectRoundTrip, expectSegment } from './helpers/code-highlight-test-helpers'

describe('code-highlight bash', () => {
  const source = [
    '#!/usr/bin/env bash',
    '# install deps',
    'set -e',
    'NODE_ENV=production npm install --no-audit',
    'echo "done: $USER"',
    'if [ -f lock ]; then',
    '  rm -rf node_modules | grep -v pnpm || true',
    'fi',
  ].join('\n')

  it('tokenizes shebang, comments, keywords, assignments and flags', () => {
    expectSegment(source, 'bash', '#!/usr/bin/env bash', 'comment')
    expectSegment(source, 'bash', '# install deps', 'comment')
    expectSegment(source, 'sh', 'set', 'builtin')
    expectSegment(source, 'sh', '-e', 'attr')
    expectSegment(source, 'shell', 'NODE_ENV', 'property')
    expectSegment(source, 'shell', 'npm', 'function')
    expectSegment(source, 'shell', '--no-audit', 'attr')
    expectSegment(source, 'bash', '"done: $USER"', 'string')
    expectSegment(source, 'bash', 'if', 'keyword')
    expectSegment(source, 'bash', 'then', 'keyword')
    expectSegment(source, 'bash', 'fi', 'keyword')
    expectRoundTrip(source, 'bash')
  })

  it('highlights variables and command substitutions as builtins', () => {
    expectSegment('echo ${HOME}/x $USER', 'bash', '${HOME}', 'builtin')
    expectSegment('echo $USER', 'bash', '$USER', 'builtin')
    expectSegment('out=$(date)', 'bash', '$(date)', 'builtin')
    expectSegment('echo `date`', 'bash', '`date`', 'builtin')
  })
})

describe('code-highlight dockerfile', () => {
  const source = [
    '# build stage',
    'FROM node:20-alpine AS build',
    'WORKDIR /app',
    'COPY package.json ./',
    'RUN npm ci --no-audit',
    'ENV NODE_ENV=production',
    'CMD ["node", "server.js"]',
  ].join('\n')

  it('tokenizes comments, instructions, flags and JSON-ish arguments', () => {
    expectSegment(source, 'dockerfile', '# build stage', 'comment')
    expectSegment(source, 'dockerfile', 'FROM', 'keyword')
    expectSegment(source, 'dockerfile', 'AS', 'keyword')
    expectSegment(source, 'dockerfile', 'WORKDIR', 'keyword')
    expectSegment(source, 'dockerfile', 'RUN', 'keyword')
    expectSegment(source, 'dockerfile', '--no-audit', 'attr')
    expectSegment(source, 'dockerfile', '20', 'number')
    expectSegment(source, 'dockerfile', '"server.js"', 'string')
    expectRoundTrip(source, 'dockerfile')
    expectRoundTrip(source, 'docker')
  })

  it('keeps `#` inside an argument out of the comment rule', () => {
    const buildArgs = 'RUN npm ci --tag="#not-a-comment"'
    expectSegment(buildArgs, 'dockerfile', '"#not-a-comment"', 'string')
    expect(colored(buildArgs, 'dockerfile').every((segment) => segment.token !== 'comment')).toBe(true)
    expectRoundTrip(buildArgs, 'dockerfile')
  })
})

describe('code-highlight makefile', () => {
  const source = [
    '# build targets',
    'BIN := app',
    '.PHONY: all clean',
    'all: main.o',
    '\tnpm run build',
    'clean:',
    '\trm -f $(BIN)',
    'ifeq ($(CI),true)',
    'endif',
  ].join('\n')

  it('tokenizes comments, variables, assignments, targets and recipe commands', () => {
    expectSegment(source, 'makefile', '# build targets', 'comment')
    expectSegment(source, 'makefile', 'BIN', 'property')
    expectSegment(source, 'makefile', '.PHONY', 'function')
    expectSegment(source, 'makefile', 'all', 'function')
    expectSegment(source, 'makefile', 'clean', 'function')
    expectSegment(source, 'makefile', 'npm', 'function')
    expectSegment(source, 'makefile', '-f', 'attr')
    expectSegment(source, 'makefile', '$(BIN)', 'builtin')
    expectSegment(source, 'makefile', 'ifeq', 'keyword')
    expectSegment(source, 'makefile', 'endif', 'keyword')
    expectRoundTrip(source, 'makefile')
  })
})

describe('code-highlight powershell', () => {
  const source = [
    '# cleanup temp files',
    "$ErrorActionPreference = 'Stop'",
    'Get-ChildItem -Path C:\\Temp -Recurse | Where-Object { $_.Length -gt 1024 }',
    "if ($env:CI -eq 'true') { Write-Host \"done\" }",
  ].join('\n')

  it('tokenizes comments, variables, cmdlets, parameters and operators', () => {
    expectSegment(source, 'powershell', '# cleanup temp files', 'comment')
    expectSegment(source, 'powershell', '$ErrorActionPreference', 'builtin')
    expectSegment(source, 'powershell', "'Stop'", 'string')
    expectSegment(source, 'powershell', 'Get-ChildItem', 'function')
    expectSegment(source, 'powershell', '-Path', 'attr')
    expectSegment(source, 'powershell', '$env:CI', 'builtin')
    expectSegment(source, 'powershell', '-eq', 'keyword')
    expectSegment(source, 'powershell', '-gt', 'keyword')
    expectSegment(source, 'powershell', '1024', 'number')
    expectSegment(source, 'powershell', 'Write-Host', 'function')
    expectSegment(source, 'powershell', '"done"', 'string')
    expectRoundTrip(source, 'powershell')
    expectRoundTrip(source, 'ps1')
  })
})

describe('code-highlight graphql', () => {
  const source = [
    '# fetch one user',
    'query User($id: ID!) {',
    '  user(id: $id) {',
    '    name',
    '    posts(first: 3) { title }',
    '  }',
    '}',
  ].join('\n')

  it('tokenizes comments, keywords, variables, fields and types', () => {
    expectSegment(source, 'graphql', '# fetch one user', 'comment')
    expectSegment(source, 'graphql', 'query', 'keyword')
    expectSegment(source, 'graphql', 'User', 'function')
    expectSegment(source, 'graphql', '$id', 'builtin')
    expectSegment(source, 'graphql', 'ID', 'builtin')
    expectSegment(source, 'graphql', 'id', 'property')
    expectSegment(source, 'graphql', 'first', 'property')
    expectSegment(source, 'graphql', '3', 'number')
    expectRoundTrip(source, 'graphql')
    expectRoundTrip(source, 'gql')
  })
})

describe('code-highlight protobuf', () => {
  const source = [
    '// user message',
    'syntax = "proto3";',
    'package demo;',
    'message User {',
    '  int64 id = 1;',
    '  repeated string tags = 3;',
    '}',
  ].join('\n')

  it('tokenizes comments, keywords, scalar types and numbers', () => {
    expectSegment(source, 'protobuf', '// user message', 'comment')
    expectSegment(source, 'protobuf', 'syntax', 'keyword')
    expectSegment(source, 'protobuf', '"proto3"', 'string')
    expectSegment(source, 'protobuf', 'message', 'keyword')
    expectSegment(source, 'protobuf', 'int64', 'builtin')
    expectSegment(source, 'protobuf', 'repeated', 'keyword')
    expectSegment(source, 'protobuf', '1', 'number')
    expectRoundTrip(source, 'protobuf')
    expectRoundTrip(source, 'proto')
  })
})

describe('code-highlight nginx / apache configs', () => {
  it('nginx: contexts, directives, numbers, strings and variables', () => {
    const source = [
      '# reverse proxy',
      'server {',
      '  listen 8080;',
      '  server_name example.com;',
      '  location /api/ {',
      '    proxy_set_header Host $host;',
      '  }',
      '}',
    ].join('\n')
    expectSegment(source, 'nginx', '# reverse proxy', 'comment')
    expectSegment(source, 'nginx', 'server', 'keyword')
    expectSegment(source, 'nginx', 'listen', 'keyword')
    expectSegment(source, 'nginx', '8080', 'number')
    expectSegment(source, 'nginx', 'server_name', 'keyword')
    expectSegment(source, 'nginx', 'location', 'keyword')
    expectSegment(source, 'nginx', 'proxy_set_header', 'keyword')
    expectSegment(source, 'nginx', '$host', 'builtin')
    expectRoundTrip(source, 'nginx')
  })

  it('apache: directives, `<Section>` tags, arguments and numbers', () => {
    const source = [
      '# site config',
      'Listen 8080',
      '<Directory /var/www>',
      '  Require all granted',
      '  Header set X-Frame-Options DENY',
      '</Directory>',
    ].join('\n')
    expectSegment(source, 'apache', '# site config', 'comment')
    expectSegment(source, 'apache', 'Listen', 'keyword')
    expectSegment(source, 'apache', '8080', 'number')
    expectSegment(source, 'apache', 'Directory', 'tag')
    expectSegment(source, 'apache', '/var/www', 'attr')
    expectSegment(source, 'apache', 'Require', 'keyword')
    expectSegment(source, 'apache', 'Header', 'keyword')
    expectRoundTrip(source, 'apache')
    expectRoundTrip(source, 'apacheconf')
    expectRoundTrip(source, 'httpd')
  })
})

const LANGUAGE_LOADERS: Record<string, () => Promise<unknown>> = {
  abap: () => import('monaco-editor/esm/vs/basic-languages/abap/abap.contribution.js'),
  apex: () => import('monaco-editor/esm/vs/basic-languages/apex/apex.contribution.js'),
  azcli: () => import('monaco-editor/esm/vs/basic-languages/azcli/azcli.contribution.js'),
  bat: () => import('monaco-editor/esm/vs/basic-languages/bat/bat.contribution.js'),
  bicep: () => import('monaco-editor/esm/vs/basic-languages/bicep/bicep.contribution.js'),
  cameligo: () => import('monaco-editor/esm/vs/basic-languages/cameligo/cameligo.contribution.js'),
  clojure: () => import('monaco-editor/esm/vs/basic-languages/clojure/clojure.contribution.js'),
  coffee: () => import('monaco-editor/esm/vs/basic-languages/coffee/coffee.contribution.js'),
  c: () => import('monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution.js'),
  cpp: () => import('monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution.js'),
  csharp: () => import('monaco-editor/esm/vs/basic-languages/csharp/csharp.contribution.js'),
  csp: () => import('monaco-editor/esm/vs/basic-languages/csp/csp.contribution.js'),
  css: () => import('monaco-editor/esm/vs/basic-languages/css/css.contribution.js'),
  cypher: () => import('monaco-editor/esm/vs/basic-languages/cypher/cypher.contribution.js'),
  dart: () => import('monaco-editor/esm/vs/basic-languages/dart/dart.contribution.js'),
  dockerfile: () => import('monaco-editor/esm/vs/basic-languages/dockerfile/dockerfile.contribution.js'),
  ecl: () => import('monaco-editor/esm/vs/basic-languages/ecl/ecl.contribution.js'),
  elixir: () => import('monaco-editor/esm/vs/basic-languages/elixir/elixir.contribution.js'),
  flow9: () => import('monaco-editor/esm/vs/basic-languages/flow9/flow9.contribution.js'),
  freemarker2: () => import('monaco-editor/esm/vs/basic-languages/freemarker2/freemarker2.contribution.js'),
  fsharp: () => import('monaco-editor/esm/vs/basic-languages/fsharp/fsharp.contribution.js'),
  go: () => import('monaco-editor/esm/vs/basic-languages/go/go.contribution.js'),
  graphql: () => import('monaco-editor/esm/vs/basic-languages/graphql/graphql.contribution.js'),
  handlebars: () => import('monaco-editor/esm/vs/basic-languages/handlebars/handlebars.contribution.js'),
  hcl: () => import('monaco-editor/esm/vs/basic-languages/hcl/hcl.contribution.js'),
  html: () => import('monaco-editor/esm/vs/basic-languages/html/html.contribution.js'),
  ini: () => import('monaco-editor/esm/vs/basic-languages/ini/ini.contribution.js'),
  java: () => import('monaco-editor/esm/vs/basic-languages/java/java.contribution.js'),
  javascript: () => import('monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js'),
  julia: () => import('monaco-editor/esm/vs/basic-languages/julia/julia.contribution.js'),
  kotlin: () => import('monaco-editor/esm/vs/basic-languages/kotlin/kotlin.contribution.js'),
  less: () => import('monaco-editor/esm/vs/basic-languages/less/less.contribution.js'),
  lexon: () => import('monaco-editor/esm/vs/basic-languages/lexon/lexon.contribution.js'),
  liquid: () => import('monaco-editor/esm/vs/basic-languages/liquid/liquid.contribution.js'),
  lua: () => import('monaco-editor/esm/vs/basic-languages/lua/lua.contribution.js'),
  m3: () => import('monaco-editor/esm/vs/basic-languages/m3/m3.contribution.js'),
  markdown: () => import('monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution.js'),
  mdx: () => import('monaco-editor/esm/vs/basic-languages/mdx/mdx.contribution.js'),
  mips: () => import('monaco-editor/esm/vs/basic-languages/mips/mips.contribution.js'),
  msdax: () => import('monaco-editor/esm/vs/basic-languages/msdax/msdax.contribution.js'),
  mysql: () => import('monaco-editor/esm/vs/basic-languages/mysql/mysql.contribution.js'),
  'objective-c': () => import('monaco-editor/esm/vs/basic-languages/objective-c/objective-c.contribution.js'),
  pascal: () => import('monaco-editor/esm/vs/basic-languages/pascal/pascal.contribution.js'),
  pascaligo: () => import('monaco-editor/esm/vs/basic-languages/pascaligo/pascaligo.contribution.js'),
  perl: () => import('monaco-editor/esm/vs/basic-languages/perl/perl.contribution.js'),
  pgsql: () => import('monaco-editor/esm/vs/basic-languages/pgsql/pgsql.contribution.js'),
  php: () => import('monaco-editor/esm/vs/basic-languages/php/php.contribution.js'),
  pla: () => import('monaco-editor/esm/vs/basic-languages/pla/pla.contribution.js'),
  postiats: () => import('monaco-editor/esm/vs/basic-languages/postiats/postiats.contribution.js'),
  powerquery: () => import('monaco-editor/esm/vs/basic-languages/powerquery/powerquery.contribution.js'),
  powershell: () => import('monaco-editor/esm/vs/basic-languages/powershell/powershell.contribution.js'),
  protobuf: () => import('monaco-editor/esm/vs/basic-languages/protobuf/protobuf.contribution.js'),
  pug: () => import('monaco-editor/esm/vs/basic-languages/pug/pug.contribution.js'),
  python: () => import('monaco-editor/esm/vs/basic-languages/python/python.contribution.js'),
  qsharp: () => import('monaco-editor/esm/vs/basic-languages/qsharp/qsharp.contribution.js'),
  r: () => import('monaco-editor/esm/vs/basic-languages/r/r.contribution.js'),
  razor: () => import('monaco-editor/esm/vs/basic-languages/razor/razor.contribution.js'),
  redis: () => import('monaco-editor/esm/vs/basic-languages/redis/redis.contribution.js'),
  redshift: () => import('monaco-editor/esm/vs/basic-languages/redshift/redshift.contribution.js'),
  restructuredtext: () => import('monaco-editor/esm/vs/basic-languages/restructuredtext/restructuredtext.contribution.js'),
  ruby: () => import('monaco-editor/esm/vs/basic-languages/ruby/ruby.contribution.js'),
  rust: () => import('monaco-editor/esm/vs/basic-languages/rust/rust.contribution.js'),
  sb: () => import('monaco-editor/esm/vs/basic-languages/sb/sb.contribution.js'),
  scala: () => import('monaco-editor/esm/vs/basic-languages/scala/scala.contribution.js'),
  scheme: () => import('monaco-editor/esm/vs/basic-languages/scheme/scheme.contribution.js'),
  scss: () => import('monaco-editor/esm/vs/basic-languages/scss/scss.contribution.js'),
  shell: () => import('monaco-editor/esm/vs/basic-languages/shell/shell.contribution.js'),
  solidity: () => import('monaco-editor/esm/vs/basic-languages/solidity/solidity.contribution.js'),
  sophia: () => import('monaco-editor/esm/vs/basic-languages/sophia/sophia.contribution.js'),
  sparql: () => import('monaco-editor/esm/vs/basic-languages/sparql/sparql.contribution.js'),
  sql: () => import('monaco-editor/esm/vs/basic-languages/sql/sql.contribution.js'),
  st: () => import('monaco-editor/esm/vs/basic-languages/st/st.contribution.js'),
  swift: () => import('monaco-editor/esm/vs/basic-languages/swift/swift.contribution.js'),
  systemverilog: () => import('monaco-editor/esm/vs/basic-languages/systemverilog/systemverilog.contribution.js'),
  tcl: () => import('monaco-editor/esm/vs/basic-languages/tcl/tcl.contribution.js'),
  twig: () => import('monaco-editor/esm/vs/basic-languages/twig/twig.contribution.js'),
  typescript: () => import('monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js'),
  typespec: () => import('monaco-editor/esm/vs/basic-languages/typespec/typespec.contribution.js'),
  vb: () => import('monaco-editor/esm/vs/basic-languages/vb/vb.contribution.js'),
  wgsl: () => import('monaco-editor/esm/vs/basic-languages/wgsl/wgsl.contribution.js'),
  xml: () => import('monaco-editor/esm/vs/basic-languages/xml/xml.contribution.js'),
  yaml: () => import('monaco-editor/esm/vs/basic-languages/yaml/yaml.contribution.js'),
}

const loadedLanguages = new Map<string, Promise<void>>()

/** 按需动态加载指定语言的 Monarch 词法高亮贡献，避免首次打开 Monaco 时解析全部 81 种语言。 */
export function ensureBasicLanguage(language: string): Promise<void> {
  const normalized = language.toLowerCase()
  const loader = LANGUAGE_LOADERS[normalized]
  if (!loader) return Promise.resolve()
  const existing = loadedLanguages.get(normalized)
  if (existing) return existing
  const promise = Promise.resolve()
    .then(() => loader())
    .then(() => undefined)
    .catch((error) => {
      if (loadedLanguages.get(normalized) === promise) {
        loadedLanguages.delete(normalized)
      }
      throw error
    })
  loadedLanguages.set(normalized, promise)
  return promise
}

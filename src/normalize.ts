import type { TQuery } from './apifox.ts'

interface ISchema {
  type?: string | string[]
  description?: string
  required?: boolean | string[]
  enum?: unknown[]
  default?: unknown
  format?: string
  nullable?: boolean
  properties?: Record<string, ISchema>
  items?: ISchema
  $ref?: string
  allOf?: ISchema[]
  oneOf?: ISchema[]
  anyOf?: ISchema[]
}
interface IParameter {
  name: string
  type?: string
  description?: string
  enable?: boolean
  required?: boolean
  schema?: ISchema
}
interface IBody {
  jsonSchema?: ISchema | string
  description?: string
  required?: boolean
  type?: string
  parameters?: IParameter[]
}
interface IResponse extends IBody {
  name?: string
  code?: string | number
  contentType?: string
  headers?: IParameter[]
  referencedResponseId?: number
  reference?: boolean
}
export interface IEndpoint {
  id: number
  folderId: number
  name: string
  method: string
  path: string
  description?: string
  status?: string
  parameters?: Record<string, IParameter[]>
  requestBody?: IBody
  responses?: IResponse[]
}

export type TFields = Record<string, Record<string, unknown>>
export interface ISnapshot {
  name: string
  directory: string
  fields: TFields
}
export type TSnapshots = Record<string, ISnapshot>

const asSchema = (value: IBody['jsonSchema']): ISchema => {
  if (typeof value !== 'string') return value ?? {}
  try { return JSON.parse(value || '{}') } catch { throw new Error('无法解析字段定义，本轮不更新快照。') }
}

const childPath = (base: string, key: string) =>
  /[.[\]\\]/.test(key) ? `${base}[${JSON.stringify(key)}]` : `${base}.${key}`

// 每轮重新读取公共定义。同一轮多个接口引用同一模型时只请求一次。
export const createNormalizer = (query: TQuery) => {
  const models = new Map<string, ISchema>()
  const components = new Map<number, IResponse>()

  return (endpoint: IEndpoint, directory: string): ISnapshot => {
    const fields: TFields = Object.create(null)
    const visiting = new Set<string>()

    // 只记录接口契约，不采集鉴权配置、示例、脚本和原始报文。
    const visit = (path: string, schema: ISchema, required?: boolean) => {
      const ref = schema.$ref?.match(/^#\/definitions\/(\d+)$/)?.[1]
      if (ref && !visiting.has(ref)) {
        if (!models.has(ref)) {
          const model = query<IBody>('schema', 'get', ref).data
          if (!model.jsonSchema) throw new Error('引用模型缺少定义，已跳过本轮。')
          models.set(ref, asSchema(model.jsonSchema))
        }
        visiting.add(ref)
        visit(path, models.get(ref)!, required)
        visiting.delete(ref)
      }
      const attrs = fields[path] ??= {}
      const sensitive = /^(Header|Cookie)|\.headers\.|password|secret|authorization|api[_-]?key|token/i.test(path)
      const attributes = {
        类型: Array.isArray(schema.type) ? [...schema.type].sort() : schema.type,
        说明: schema.description, 必填: required, 格式: schema.format, 可为空: schema.nullable,
        枚举: sensitive ? undefined : schema.enum?.slice().sort(),
        默认值: sensitive || typeof schema.default === 'object' && schema.default !== null ? undefined : schema.default,
        引用: schema.$ref
      }
      for (const [key, value] of Object.entries(attributes)) {
        if (value !== undefined) attrs[key] = value
      }
      for (const [key, field] of Object.entries(schema.properties ?? {})) {
        const mandatory = Array.isArray(schema.required) ? schema.required.includes(key) : field.required === true
        visit(childPath(path, key), field, mandatory)
      }
      if (schema.items) visit(path + '[]', schema.items)
      for (const kind of ['allOf', 'anyOf', 'oneOf'] as const) {
        schema[kind]?.forEach((item, index) => visit(`${path}.${kind}[${index}]`, item))
      }
    }

    const parameters = (prefix: string, list: IParameter[] = []) => {
      for (const param of list) {
        const path = childPath(prefix, param.name)
        const schema = param.schema ?? {}
        visit(path, { ...schema, type: schema.type ?? param.type, description: param.description ?? schema.description }, param.required === true)
        fields[path].启用 = param.enable !== false
      }
    }

    const { name, path, method, status, description, requestBody, responses = [] } = endpoint
    fields.接口 = { 名称: name, 目录: directory, 方法: method, 路径: path, 状态: status ?? '', 说明: description ?? '' }
    for (const [location, list] of Object.entries(endpoint.parameters ?? {})) {
      parameters(location[0].toUpperCase() + location.slice(1), list)
    }
    if (requestBody && requestBody.type !== 'none') {
      fields.Body = { 内容类型: requestBody.type ?? '', 请求说明: requestBody.description ?? '' }
      visit('Body', asSchema(requestBody.jsonSchema), requestBody.required === true)
      parameters('Form', requestBody.parameters)
    }

    for (const item of responses) {
      const id = item.referencedResponseId
      let response = item
      if (id && item.reference !== false) {
        if (!components.has(id)) components.set(id, query<IResponse>('response-component', 'get', String(id)).data)
        response = components.get(id)!
      }
      const base = `响应 ${response.code ?? item.code ?? '默认'}`
      let prefix = base
      for (let i = 2; fields[prefix]; i++) prefix = `${base} (${i})`
      fields[prefix] = { 名称: response.name ?? '', 内容类型: response.contentType ?? '', 响应说明: response.description ?? '' }
      visit(prefix, asSchema(response.jsonSchema))
      parameters(prefix + '.headers', response.headers)
    }
    return { name, directory, fields }
  }
}

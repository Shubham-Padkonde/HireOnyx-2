import test from 'node:test'
import assert from 'node:assert/strict'
import { ESLint } from 'eslint'

test('client lint checks DOM and JSX markup while allowing ordinary text', async () => {
  const lint = new ESLint()
  const rulesFor = async (source, filePath = 'src/PolicyFixture.jsx') => {
    const [result] = await lint.lintText(source, { filePath })
    return result.messages.map(message => message.ruleId)
  }
  // These strings are only parsed, never rendered or executed.
  const dom = 'export function show(node, title) { node.innerHTML = title }'
  assert.deepEqual(await rulesFor(dom, 'public/fixture.js'), ['no-unsanitized/property'])
  assert.deepEqual(await rulesFor('export function show(node, title) { node.insertAdjacentHTML("beforeend", title) }'), ['no-unsanitized/method'])
  assert.deepEqual(await rulesFor('export function Job({title}) { return <p dangerouslySetInnerHTML={{__html: title}} /> }'), ['no-restricted-syntax'])
  assert.deepEqual(await rulesFor('export function Job({title}) { return <iframe srcDoc={title} /> }'), ['no-restricted-syntax'])
  assert.deepEqual(await rulesFor('export function Job({title}) { return <p>{title}</p> }'), [])
})

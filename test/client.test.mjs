import test from 'node:test'
import assert from 'node:assert/strict'

// Клиентский бандл DSH — обычный модуль, который сам регистрируется в загрузчике.
// Проверяем без браузера: фабрика должна вернуть apply, а apply — занять оба слота
// (значок в сайдбаре и большую панель). Раньше панель молча не появлялась.

const fakeReact = {
  createElement: () => ({}),
  useState: () => [undefined, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
}

let loaded = null
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      loaded = definition
    },
  },
}

test('client bundle registers sidebar icon and main panel', async () => {
  await import('../lib/client.js')
  assert.ok(loaded, 'бандл не вызвал window.__ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-forge')
  const exported = loaded.factory((name) => {
    assert.equal(name, 'react', 'клиент просит только React')
    return fakeReact
  })
  assert.equal(typeof exported.apply, 'function')
  assert.deepEqual(exported.inject, ['slots'])

  const injected = []
  const registered = []
  const ctx = {
    slots: {
      inject(name, register) {
        injected.push(name)
        register()
      },
      register(registration, component) {
        assert.equal(typeof component, 'function', `${registration.name}: нужен компонент`)
        registered.push(registration)
      },
    },
  }
  exported.apply(ctx)

  assert.deepEqual(injected, ['sidebar.panellist', 'main'])
  const icon = registered.find((entry) => entry.name === 'sidebar.panellist')
  const panel = registered.find((entry) => entry.name === 'main')
  assert.equal(icon?.id, 'dsh-forge')
  assert.equal(typeof icon?.label, 'function')
  assert.equal(panel?.key, 'dsh-forge')
  assert.ok(Number.isFinite(icon?.order))
})

test('client survives a host without the slots service', async () => {
  const exported = loaded.factory(() => fakeReact)
  assert.doesNotThrow(() => exported.apply({}))
  assert.doesNotThrow(() => exported.apply({ slots: { register: () => {} } }))
})

test('dictionaries ru/en/zh share one key set', async () => {
  const exported = loaded.factory(() => fakeReact)
  const { LOCALES, t } = exported.__i18n
  const keys = (locale) => Object.keys(locale).sort()
  const base = keys(LOCALES.en)
  assert.deepEqual(keys(LOCALES.ru), base, 'ru keys differ from en')
  assert.deepEqual(keys(LOCALES.zh), base, 'zh keys differ from en')
  assert.ok(base.length > 90, `dictionary is too small: ${base.length}`)

  assert.equal(t('nameRequired', null).length > 0, true)
  const withVars = t('buildMeta', { size: '1 GB', files: 3, id: 'x', integrity: '' })
  assert.ok(withVars.includes('1 GB'), withVars)
  assert.ok(withVars.includes('3'), withVars)
  assert.ok(t('unknown.key') === 'unknown.key')
})

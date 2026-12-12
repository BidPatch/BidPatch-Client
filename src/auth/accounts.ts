export const sample = { email: 'demo@example.com', password: 'BidPatch-demo' }

async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, hash: 'SHA-256', iterations: 600_000 },
    key,
    256,
  )
  return new Uint8Array(bits)
}

async function credential(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return { salt, hash: await derive(password, salt) }
}

export function createAccounts() {
  const records = new Map<string, Awaited<ReturnType<typeof credential>>>()

  return async function authenticate(
    mode: 'login' | 'signup',
    address: string,
    password: string,
    signal?: AbortSignal,
  ) {
    const email = address.trim().toLowerCase()
    if (!/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*@example\.com$/.test(email) || email.length > 76) {
      throw new Error('영문, 숫자, 점, 밑줄, 하이픈으로 만든 @example.com 주소를 입력해 주세요.')
    }
    if (password.trim().length < 8 || password.length > 128) {
      throw new Error('데모 비밀번호를 8~128자로 입력해 주세요. 앞뒤 공백은 최소 길이에서 제외해요.')
    }
    if (!globalThis.crypto?.subtle) {
      throw new Error('이 환경에서는 비밀번호를 검증할 수 없어요. HTTPS 또는 localhost에서 열어 주세요.')
    }
    if (mode === 'signup') {
      const duplicate = '이미 가입된 예시 이메일이에요. 로그인해 주세요.'
      if (email === sample.email || records.has(email)) throw new Error(duplicate)
      const record = await credential(password)
      signal?.throwIfAborted()
      if (records.has(email)) throw new Error(duplicate)
      records.set(email, record)
    } else {
      if (email === sample.email && !records.has(email)) {
        records.set(email, await credential(sample.password))
      }
      const record = records.get(email)
      const hash = record && (await derive(password, record.salt))
      if (!record || !hash || !record.hash.every((byte, i) => byte === hash[i])) {
        throw new Error('예시 이메일이나 데모 비밀번호가 맞지 않아요.')
      }
    }
    return email
  }
}

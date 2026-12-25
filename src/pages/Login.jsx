import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { returnAfterLogin } from '../lib/quickAddLink'
import { useToast } from '../context/ToastContext'

export default function Login() {
  const { login, resetPassword } = useAuth()
  const { toast } = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [resetting, setResetting] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      await login(email, password)
      navigate(returnAfterLogin(location.state?.from), { replace: true })
    } catch {
      setError('Invalid email or password.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleForgotPassword = async () => {
    if (!email) {
      setError('Enter your email above first, then tap "Forgot password?".')
      return
    }
    setError('')
    setResetting(true)
    try {
      await resetPassword(email)
      toast(`Password reset email sent to ${email}.`)
    } catch {
      // Firebase declines to say whether the address exists, so this stays
      // generic rather than confirming or denying an account either way.
      toast('Could not send the reset email. Check the address and try again.')
    } finally {
      setResetting(false)
    }
  }

  return (
    <div className="relative min-h-svh flex items-center justify-center overflow-hidden px-4">
      <div className="pointer-events-none absolute -top-32 -left-24 h-72 w-72 rounded-full bg-indigo-500/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 -right-24 h-72 w-72 rounded-full bg-violet-500/15 blur-3xl" />

      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-sm card p-8 space-y-5"
      >
        <div className="text-center space-y-1">
          <span className="arc-core mx-auto mb-4 block h-14 w-14" aria-hidden="true" />
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">MyVaravuSelavu</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">Sign in to your tracker</p>
        </div>

        {error && (
          <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 dark:bg-red-950/40 dark:border-red-900 dark:text-red-400">
            {error}
          </div>
        )}

        {/* Real labels, visually hidden.
            A placeholder is not a label: it disappears the moment you type, and
            a screen reader announcing "edit text" tells you nothing about which
            field you are in. The design keeps the placeholder look; the label
            exists for anything that is not a pair of eyes. */}
        <div className="space-y-3">
          <label htmlFor="login-email" className="sr-only">
            Email
          </label>
          <input
            id="login-email"
            name="email"
            type="email"
            required
            autoComplete="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="input"
          />
          <label htmlFor="login-password" className="sr-only">
            Password
          </label>
          <input
            id="login-password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="input"
          />
        </div>

        <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5 text-sm">
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>

        <button
          type="button"
          onClick={handleForgotPassword}
          disabled={resetting}
          className="w-full text-center text-sm text-gray-400 hover:text-gray-200 dark:text-gray-500 dark:hover:text-gray-300"
        >
          {resetting ? 'Sending…' : 'Forgot password?'}
        </button>
      </form>
    </div>
  )
}

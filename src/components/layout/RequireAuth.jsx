import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { QUICK_ADD_PATH } from '../../lib/quickAddLink'
import BootSplash from './BootSplash'

export default function RequireAuth({ children }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  // BootSplash stays blank for its first 400ms, so a fast auth resolve — which
  // is nearly all of them — shows nothing at all rather than a flash.
  if (loading) return <BootSplash />

  if (!user) {
    // A quick-add link survives logging in: Login sends you back to it with
    // its values. Every other page still lands on Home, as before.
    const from = location.pathname === QUICK_ADD_PATH ? `${location.pathname}${location.search}` : null
    return <Navigate to="/login" replace state={from ? { from } : undefined} />
  }

  return children
}

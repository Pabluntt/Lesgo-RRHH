export interface DemoUser {
  id: number
  username: string
  passwordHash: string
  role: string
  roles?:string[]
  employeeId: number
}

export interface AuthenticatedUser {
  id: number
  username: string
  role: string
  roles?:string[]
  employeeId: number
  /** Sesión limitada a autoservicio por cuenta o empleado inactivo. */
  inactive?: boolean
  // 'demo': cuenta en memoria (admin de prueba); 'db': cuenta en rrhh.usuario.
  source: 'demo' | 'db'
}

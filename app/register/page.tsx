import { redirect } from 'next/navigation';
import { getCurrentUser } from '../../lib/auth';
import AuthForm from '../../components/auth-form';
export default async function Register(){if(await getCurrentUser())redirect('/chat-juridico');return <AuthForm mode="register"/>;}

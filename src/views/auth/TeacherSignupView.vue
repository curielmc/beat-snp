<template>
  <div class="card bg-base-100 shadow-xl">
    <div class="card-body">
      <h2 class="card-title justify-center text-2xl mb-2">Teacher Sign Up</h2>

      <!-- Step 1: Teacher Info -->
      <div v-if="step === 1" class="space-y-4">
        <div class="form-control">
          <label class="label"><span class="label-text">Invite Code</span></label>
          <input v-model="inviteCode" type="text" placeholder="Enter your teacher invite code"
            class="input input-bordered w-full font-mono tracking-widest uppercase"
            @input="inviteCode = inviteCode.toUpperCase()" />
          <label class="label"><span class="label-text-alt text-base-content/50">Contact your administrator to get an invite code.</span></label>
        </div>

        <div class="form-control">
          <label class="label"><span class="label-text">Full Name</span></label>
          <input v-model="name" type="text" placeholder="Your full name" class="input input-bordered w-full" />
        </div>
        <div class="form-control">
          <label class="label"><span class="label-text">Email</span></label>
          <input v-model="email" type="email" placeholder="teacher@school.edu" class="input input-bordered w-full" />
        </div>
        <div class="form-control">
          <label class="label"><span class="label-text">Password</span></label>
          <input v-model="password" type="password" placeholder="Min 6 characters" class="input input-bordered w-full" />
        </div>
        <p v-if="error" class="text-error text-sm">{{ error }}</p>
        <button class="btn btn-primary btn-block" :class="{ 'loading': submitting }" :disabled="submitting" @click="handleSubmit">
          Create Account
        </button>
      </div>

      <!-- Step 2: waiting for approval -->
      <div v-if="step === 2" class="space-y-4 text-center">
        <div class="alert alert-info">
          <span>Account created. An administrator has to approve it before you can create a class.</span>
        </div>
        <p class="text-sm text-base-content/60">Once approved, sign in again and create your class to get its join code.</p>
      </div>

      <div class="text-center mt-4">
        <RouterLink to="/login" class="link link-primary text-sm">Already have an account? Log in</RouterLink>
      </div>
      <p class="text-center text-xs text-base-content/50 mt-2">
        By signing up, you agree to our <RouterLink to="/terms" class="link link-primary">Terms &amp; Conditions</RouterLink>
      </p>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useAuthStore } from '../../stores/auth'
import { supabase } from '../../lib/supabase'

const auth = useAuthStore()

const step = ref(1)
const inviteCode = ref('')
const name = ref('')
const email = ref('')
const password = ref('')
const error = ref('')
const submitting = ref(false)

async function handleSubmit() {
  error.value = ''
  if (!inviteCode.value.trim()) { error.value = 'Invite code is required'; return }
  if (!name.value.trim()) { error.value = 'Name is required'; return }
  if (!email.value.includes('@')) { error.value = 'Enter a valid email'; return }
  if (password.value.length < 6) { error.value = 'Password must be at least 6 characters'; return }

  submitting.value = true

  // 1. Validate invite code before creating account
  const { data: codeOk } = await supabase.rpc('check_teacher_invite_code', { invite_code: inviteCode.value })
  if (!codeOk) {
    error.value = 'Invalid, used or expired invite code. Please check with your administrator.'
    submitting.value = false
    return
  }

  // 2. Create the auth account
  const signupResult = await auth.signup({
    email: email.value,
    password: password.value,
    fullName: name.value,
    role: 'teacher'
  })

  if (signupResult.error) {
    error.value = signupResult.error
    submitting.value = false
    return
  }

  // 3. Consume the invite code
  await supabase.rpc('use_teacher_invite_code', {
    invite_code: inviteCode.value.toUpperCase(),
    new_user_id: auth.currentUser.id
  })

  submitting.value = false
  step.value = 2
}
</script>

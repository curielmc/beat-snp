<template>
  <div class="min-h-screen bg-base-200">
    <div class="max-w-4xl mx-auto p-4 space-y-6">
      <!-- Header -->
      <div class="text-center space-y-4 pt-8">
        <div class="flex justify-center">
          <LogoIcon size="lg" />
        </div>
        <div class="space-y-2">
          <h1 class="text-4xl font-bold text-primary">Beat the S&P 500</h1>
          <p class="text-base-content/70">Public Leaderboard &mdash; See who's outperforming the market</p>
        </div>
        <div class="flex justify-center gap-2 mt-4">
          <RouterLink to="/login" class="btn btn-ghost btn-sm">Log In</RouterLink>
          <RouterLink to="/signup" class="btn btn-primary btn-sm">Sign Up</RouterLink>
        </div>
      </div>

      <div v-if="loading" class="flex justify-center py-12">
        <span class="loading loading-spinner loading-lg"></span>
      </div>

      <p v-else-if="failed" role="alert" class="text-center text-error">The leaderboard could not be loaded. Please try again.</p>

      <template v-else>
        <input v-model="search" type="text" aria-label="Search by name" placeholder="Search by name..." class="input input-bordered w-full" />

        <table class="table bg-base-100 shadow-sm">
          <thead>
            <tr><th>#</th><th>Name</th><th class="text-right">Return</th></tr>
          </thead>
          <tbody>
            <tr v-for="e in shown" :key="e.rank">
              <td>{{ e.rank }}</td>
              <td>
                <RouterLink v-if="e.username" :to="`/u/${e.username}`" class="link link-primary">{{ e.name }}</RouterLink>
                <span v-else>{{ e.name }}</span>
              </td>
              <td class="text-right font-mono" :class="e.score >= 0 ? 'text-success' : 'text-error'">
                {{ e.score >= 0 ? '+' : '' }}{{ e.score.toFixed(2) }}%
              </td>
            </tr>
            <tr v-if="!shown.length"><td colspan="3" class="text-center text-base-content/60">No portfolios to show.</td></tr>
          </tbody>
        </table>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import LogoIcon from '../../components/LogoIcon.vue'

const loading = ref(true)
const failed = ref(false)
const entries = ref([])
const search = ref('')

const shown = computed(() => {
  const q = search.value.toLowerCase()
  return entries.value.filter(e => e.name.toLowerCase().includes(q))
})

onMounted(async () => {
  try {
    const res = await fetch('/api/public-leaderboard')
    if (!res.ok) throw new Error(res.status)
    const body = await res.json()
    entries.value = body.entries.map((e, i) => ({ ...e, rank: i + 1 }))
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
})
</script>

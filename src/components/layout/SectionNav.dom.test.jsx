// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import SectionNav from './SectionNav'
import { SECTIONS, destinationActive } from './navigation'

describe('grouped navigation preserves every workflow', () => {
  for (const section of SECTIONS) {
    it(`can navigate between all ${section.label} pages`, () => {
      render(<MemoryRouter initialEntries={[section.items.at(-1).to]}><SectionNav /></MemoryRouter>)
      expect(screen.getByRole('navigation', { name: `${section.label} sections` })).toBeInTheDocument()
      for (const item of section.items) {
        const link = screen.getByRole('link', { name: item.label })
        expect(link).toHaveAttribute('href', item.to)
        fireEvent.click(link)
        expect(link).toHaveAttribute('aria-current', 'page')
        expect(screen.getAllByRole('link').filter((el) => el.getAttribute('aria-current') === 'page')).toHaveLength(1)
        expect(destinationActive(section.items[0].to, item.to)).toBe(true)
        expect(destinationActive('/', item.to)).toBe(false)
      }
    })
  }
  it('does not add section tabs to unrelated pages', () => {
    const { container } = render(<MemoryRouter initialEntries={['/shopping']}><SectionNav /></MemoryRouter>)
    expect(container).toBeEmptyDOMElement()
  })
  it('does not highlight other sections or unknown paths', () => {
    expect(destinationActive('/balances', '/profit')).toBe(false)
    expect(destinationActive('/history', '/unknown')).toBe(false)
    expect(destinationActive('/cash', '/balances')).toBe(false)
  })
})
